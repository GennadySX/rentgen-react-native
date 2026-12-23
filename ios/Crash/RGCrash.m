#import "RGCrash.h"
#include <TargetConditionals.h>
#include <dlfcn.h>
#include <errno.h>
#include <fcntl.h>
#include <limits.h>
#include <mach-o/dyld.h>
#include <mach-o/loader.h>
#include <mach/mach.h>
#include <pthread.h>
#include <signal.h>
#include <stdatomic.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/ucontext.h>
#include <sys/utsname.h>
#include <time.h>
#include <unistd.h>

#if TARGET_OS_TV || TARGET_OS_WATCH
#define RG_ALL_THREADS 0
#else
#define RG_ALL_THREADS 1
#endif

#define RG_MAX_IMAGES 4096
#define RG_MAX_THREADS 96
#define RG_CRASHED_FRAMES 200
#define RG_OTHER_FRAMES 48
#define RG_ALT_STACK (128 * 1024)

typedef struct {
  uintptr_t base;
  uintptr_t end;
  const char *path;
  uintptr_t info;
  uint8_t uuid[16];
} RGImage;

typedef struct {
  uintptr_t pc;
  bool exact;
} RGFrame;

static const int kSignals[] = {SIGABRT, SIGSEGV, SIGBUS, SIGILL, SIGFPE, SIGTRAP, SIGSYS};
#define RG_SIGNAL_COUNT (sizeof(kSignals) / sizeof(kSignals[0]))

static RGImage gImages[RG_MAX_IMAGES];
static bool gUsed[RG_MAX_IMAGES];
static _Atomic int gImageCount;
static struct sigaction gPrevious[RG_SIGNAL_COUNT];
static NSUncaughtExceptionHandler *gPreviousException;
static char gPath[PATH_MAX];
static char gTempPath[PATH_MAX];
static char gMeta[512];
static _Atomic bool gBusy;
static _Atomic bool gWritten;
static _Atomic(uintptr_t) gOwner;
static RGFrame gFrames[RG_CRASHED_FRAMES];

static int gFile = -1;
static char gBuffer[4096];
static size_t gLength;

static void rg_flush(void) {
  size_t done = 0;
  while (done < gLength) {
    ssize_t n = write(gFile, gBuffer + done, gLength - done);
    if (n < 0 && errno == EINTR) continue;
    if (n <= 0) break;
    done += (size_t)n;
  }
  gLength = 0;
}

static void rg_char(char c) {
  if (gLength == sizeof(gBuffer)) rg_flush();
  gBuffer[gLength++] = c;
}

static void rg_text(const char *s) {
  while (*s) rg_char(*s++);
}

static void rg_escaped(char c) {
  if (c == '\n') rg_text("\\n");
  else if (c == '\\') rg_text("\\\\");
  else if (c != '\r') rg_char(c);
}

static void rg_hex(uint64_t value) {
  char digits[16];
  int n = 0;
  do {
    digits[n++] = "0123456789abcdef"[value & 15];
    value >>= 4;
  } while (value);
  while (n) rg_char(digits[--n]);
}

static void rg_int(int64_t value) {
  char digits[20];
  int n = 0;
  uint64_t rest = value < 0 ? 0 - (uint64_t)value : (uint64_t)value;
  if (value < 0) rg_char('-');
  do {
    digits[n++] = (char)('0' + rest % 10);
    rest /= 10;
  } while (rest);
  while (n) rg_char(digits[--n]);
}

static bool rg_read(uintptr_t address, void *out, size_t size) {
  vm_size_t got = 0;
  return vm_read_overwrite(mach_task_self(), (vm_address_t)address, size, (vm_address_t)out, &got) == KERN_SUCCESS && got == size;
}

static uintptr_t rg_strip(uintptr_t address) {
#if defined(__arm64__)
  return address & 0x0000007fffffffffULL;
#else
  return address;
#endif
}

static int rg_walk(uintptr_t fp, RGFrame *frames, int count, int max) {
  while (fp && (fp & 7) == 0 && count < max) {
    uintptr_t link[2];
    if (!rg_read(fp, link, sizeof(link))) break;
    uintptr_t pc = rg_strip(link[1]);
    if (pc < 4096) break;
    frames[count++] = (RGFrame){pc, false};
    if (link[0] <= fp) break;
    fp = link[0];
  }
  return count;
}

static int rg_image(uintptr_t pc) {
  int count = atomic_load(&gImageCount);
  for (int i = 0; i < count; i++) {
    if (pc >= gImages[i].base && pc < gImages[i].end) return i;
  }
  return -1;
}

static void rg_write_frames(const RGFrame *frames, int count) {
  for (int i = 0; i < count; i++) {
    int image = rg_image(frames[i].pc);
    if (image >= 0) gUsed[image] = true;
    rg_text("F ");
    rg_int(image);
    rg_char(' ');
    rg_char(frames[i].exact ? '1' : '0');
    rg_char(' ');
    rg_hex(frames[i].pc);
    rg_char('\n');
  }
}

static void rg_write_thread(int index, bool crashed, const char *name) {
  rg_text("T ");
  rg_int(index);
  rg_text(crashed ? " 1 " : " 0 ");
  for (const char *c = name; *c; c++) rg_escaped(*c);
  rg_char('\n');
}

#if RG_ALL_THREADS
static int rg_thread_frames(thread_t thread, RGFrame *frames, int max) {
#if defined(__arm64__)
  arm_thread_state64_t state;
  mach_msg_type_number_t size = ARM_THREAD_STATE64_COUNT;
  if (thread_get_state(thread, ARM_THREAD_STATE64, (thread_state_t)&state, &size) != KERN_SUCCESS) return 0;
  frames[0] = (RGFrame){rg_strip((uintptr_t)arm_thread_state64_get_pc(state)), true};
  return rg_walk(rg_strip((uintptr_t)arm_thread_state64_get_fp(state)), frames, 1, max);
#elif defined(__x86_64__)
  x86_thread_state64_t state;
  mach_msg_type_number_t size = x86_THREAD_STATE64_COUNT;
  if (thread_get_state(thread, x86_THREAD_STATE64, (thread_state_t)&state, &size) != KERN_SUCCESS) return 0;
  frames[0] = (RGFrame){state.__rip, true};
  return rg_walk(state.__rbp, frames, 1, max);
#else
  return 0;
#endif
}
#endif

static int rg_context_frames(const ucontext_t *context, RGFrame *frames, int max) {
#if defined(__arm64__)
  uintptr_t pc = rg_strip((uintptr_t)arm_thread_state64_get_pc(context->uc_mcontext->__ss));
  uintptr_t lr = rg_strip((uintptr_t)arm_thread_state64_get_lr(context->uc_mcontext->__ss));
  uintptr_t fp = rg_strip((uintptr_t)arm_thread_state64_get_fp(context->uc_mcontext->__ss));
  int count = 0;
  frames[count++] = (RGFrame){pc, true};
  uintptr_t link[2];
  bool leaf = lr != pc && rg_image(lr) >= 0 && (!rg_read(fp, link, sizeof(link)) || rg_strip(link[1]) != lr);
  if (leaf) frames[count++] = (RGFrame){lr, false};
  return rg_walk(fp, frames, count, max);
#elif defined(__x86_64__)
  frames[0] = (RGFrame){context->uc_mcontext->__ss.__rip, true};
  return rg_walk(context->uc_mcontext->__ss.__rbp, frames, 1, max);
#else
  return 0;
#endif
}

static void rg_write_threads(const RGFrame *crashed, int crashedCount) {
#if RG_ALL_THREADS
  thread_act_array_t threads = NULL;
  mach_msg_type_number_t count = 0;
  thread_t self = pthread_mach_thread_np(pthread_self());
  if (task_threads(mach_task_self(), &threads, &count) == KERN_SUCCESS) {
    for (mach_msg_type_number_t i = 0; i < count; i++) {
      if (threads[i] != self) thread_suspend(threads[i]);
    }
    int written = 0;
    for (mach_msg_type_number_t i = 0; i < count; i++) {
      bool isSelf = threads[i] == self;
      if (!isSelf && written >= RG_MAX_THREADS) continue;
      written++;
      thread_extended_info_data_t info;
      mach_msg_type_number_t size = THREAD_EXTENDED_INFO_COUNT;
      info.pth_name[0] = 0;
      if (thread_info(threads[i], THREAD_EXTENDED_INFO, (thread_info_t)&info, &size) != KERN_SUCCESS) info.pth_name[0] = 0;
      info.pth_name[sizeof(info.pth_name) - 1] = 0;
      rg_write_thread((int)i, isSelf, info.pth_name[0] ? info.pth_name : (i == 0 ? "main" : ""));
      if (isSelf) {
        rg_write_frames(crashed, crashedCount);
      } else {
        RGFrame frames[RG_OTHER_FRAMES];
        rg_write_frames(frames, rg_thread_frames(threads[i], frames, RG_OTHER_FRAMES));
      }
    }
    rg_flush();
    for (mach_msg_type_number_t i = 0; i < count; i++) {
      if (threads[i] != self) thread_resume(threads[i]);
    }
    return;
  }
#endif
  rg_write_thread(0, true, pthread_main_np() ? "main" : "");
  rg_write_frames(crashed, crashedCount);
}

static void rg_write_notes(void) {
  int count = atomic_load(&gImageCount);
  for (int i = 0; i < count; i++) {
    if (!gImages[i].info) continue;
    uint64_t info[2];
    if (!rg_read(gImages[i].info, info, sizeof(info)) || info[0] == 0 || info[0] > 16 || info[1] == 0) continue;
    uintptr_t cursor = (uintptr_t)info[1] & 0x0000ffffffffffffULL;
    char c = 0;
    if (!rg_read(cursor, &c, 1) || c == 0) continue;
    rg_text("N ");
    rg_int(i);
    rg_char(' ');
    gUsed[i] = true;
    for (int n = 0; n < 2048 && rg_read(cursor + (uintptr_t)n, &c, 1) && c; n++) rg_escaped(c);
    rg_char('\n');
  }
}

static void rg_write_images(void) {
  int count = atomic_load(&gImageCount);
  for (int i = 0; i < count; i++) {
    if (!gUsed[i]) continue;
    rg_text("I ");
    rg_int(i);
    rg_char(' ');
    rg_hex(gImages[i].base);
    rg_char(' ');
    for (int b = 0; b < 16; b++) {
      rg_char("0123456789ABCDEF"[gImages[i].uuid[b] >> 4]);
      rg_char("0123456789ABCDEF"[gImages[i].uuid[b] & 15]);
    }
    rg_char(' ');
    for (const char *c = gImages[i].path; *c; c++) rg_escaped(*c);
    rg_char('\n');
  }
}

static bool rg_begin(void) {
  gFile = open(gTempPath, O_CREAT | O_WRONLY | O_TRUNC, 0600);
  if (gFile < 0) return false;
  gLength = 0;
  struct timespec now = {0, 0};
  clock_gettime(CLOCK_REALTIME, &now);
  rg_text("D ");
  rg_int((int64_t)now.tv_sec * 1000 + now.tv_nsec / 1000000);
  rg_char('\n');
  rg_text(gMeta);
  return true;
}

static void rg_end(const RGFrame *frames, int count) {
  rg_flush();
  rg_write_threads(frames, count);
  rg_write_images();
  rg_flush();
  close(gFile);
  gFile = -1;
  rename(gTempPath, gPath);
  atomic_store(&gWritten, true);
}

static void rg_restore(void) {
  for (size_t i = 0; i < RG_SIGNAL_COUNT; i++) sigaction(kSignals[i], &gPrevious[i], NULL);
}

static bool rg_enter(void) {
  bool expected = false;
  if (atomic_compare_exchange_strong(&gBusy, &expected, true)) {
    atomic_store(&gOwner, (uintptr_t)pthread_self());
    return true;
  }
  if (atomic_load(&gOwner) != (uintptr_t)pthread_self()) {
    for (int i = 0; i < 50 && !atomic_load(&gWritten); i++) usleep(100000);
  }
  return false;
}

static void rg_signal(int sig, siginfo_t *info, void *context) {
  int saved = errno;
  if (rg_enter()) {
    int count = context ? rg_context_frames((const ucontext_t *)context, gFrames, RG_CRASHED_FRAMES) : 0;
    if (rg_begin()) {
      rg_text("S ");
      rg_int(sig);
      rg_char(' ');
      rg_int(info ? info->si_code : 0);
      rg_char(' ');
      rg_hex(info ? (uintptr_t)info->si_addr : 0);
      rg_char('\n');
      rg_write_notes();
      rg_end(gFrames, count);
    }
  }
  rg_restore();
  errno = saved;
  bool fault = sig == SIGSEGV || sig == SIGBUS || sig == SIGILL || sig == SIGFPE;
  bool sent = !info || info->si_code <= 0 || info->si_code >= 0x10000;
  if (!fault || sent) raise(sig);
}

static void rg_line(char tag, NSString *text) {
  const char *value = text.UTF8String ?: "";
  rg_char(tag);
  rg_char(' ');
  for (const char *c = value; *c; c++) rg_escaped(*c);
  rg_char('\n');
}

static void rg_exception(NSException *exception) {
  if (rg_enter()) {
    int count = 0;
    for (NSNumber *address in exception.callStackReturnAddresses) {
      if (count == RG_CRASHED_FRAMES) break;
      gFrames[count++] = (RGFrame){rg_strip((uintptr_t)address.unsignedLongLongValue), false};
    }
    NSString *name = exception.name ?: @"NSException";
    NSString *reason = exception.reason ?: @"";
    if (rg_begin()) {
      rg_line('E', name);
      rg_line('R', reason);
      rg_end(gFrames, count);
    }
  }
  if (gPreviousException) gPreviousException(exception);
}

static void rg_image_added(const struct mach_header *header, intptr_t slide) {
  int index = atomic_load(&gImageCount);
  if (index >= RG_MAX_IMAGES || header->magic != MH_MAGIC_64) return;
  Dl_info found;
  RGImage image = {0};
  image.base = (uintptr_t)header;
  image.path = dladdr(header, &found) && found.dli_fname ? found.dli_fname : "";
  const struct mach_header_64 *header64 = (const struct mach_header_64 *)header;
  const struct load_command *command = (const struct load_command *)(header64 + 1);
  for (uint32_t i = 0; i < header64->ncmds; i++) {
    if (command->cmd == LC_UUID) {
      memcpy(image.uuid, ((const struct uuid_command *)command)->uuid, 16);
    } else if (command->cmd == LC_SEGMENT_64) {
      const struct segment_command_64 *segment = (const struct segment_command_64 *)command;
      if (strcmp(segment->segname, SEG_TEXT) == 0) image.end = (uintptr_t)(segment->vmaddr + segment->vmsize) + (uintptr_t)slide;
      const struct section_64 *section = (const struct section_64 *)(segment + 1);
      for (uint32_t s = 0; s < segment->nsects; s++) {
        if (strncmp(section[s].sectname, "__crash_info", 16) == 0) image.info = (uintptr_t)section[s].addr + (uintptr_t)slide;
      }
    }
    command = (const struct load_command *)((const char *)command + command->cmdsize);
  }
  gImages[index] = image;
  atomic_store(&gImageCount, index + 1);
}

static void rg_alt_stack(void) {
#if RG_ALL_THREADS
  stack_t current;
  if (sigaltstack(NULL, &current) == 0 && !(current.ss_flags & SS_DISABLE) && current.ss_size >= RG_ALT_STACK) return;
  stack_t stack = {.ss_sp = malloc(RG_ALT_STACK), .ss_size = RG_ALT_STACK, .ss_flags = 0};
  if (stack.ss_sp) sigaltstack(&stack, NULL);
#endif
}

static NSString *rg_meta_value(NSString *value) {
  return [[value ?: @"" stringByReplacingOccurrencesOfString:@"\t" withString:@" "] stringByReplacingOccurrencesOfString:@"\n" withString:@" "];
}

void RGCrashInstall(NSString *path) {
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    NSString *temp = [path stringByAppendingString:@".tmp"];
    if (![path getFileSystemRepresentation:gPath maxLength:sizeof(gPath)]) return;
    if (![temp getFileSystemRepresentation:gTempPath maxLength:sizeof(gTempPath)]) return;

    NSBundle *bundle = NSBundle.mainBundle;
    struct utsname system;
    uname(&system);
    NSOperatingSystemVersion os = NSProcessInfo.processInfo.operatingSystemVersion;
    NSString *meta = [NSString stringWithFormat:@"A %@\t%@\t%@\t%ld.%ld.%ld\t%s\n",
                      rg_meta_value(bundle.bundleIdentifier),
                      rg_meta_value([bundle objectForInfoDictionaryKey:@"CFBundleShortVersionString"]),
                      rg_meta_value([bundle objectForInfoDictionaryKey:@"CFBundleVersion"]),
                      (long)os.majorVersion, (long)os.minorVersion, (long)os.patchVersion, system.machine];
    strlcpy(gMeta, meta.UTF8String, sizeof(gMeta));
    size_t length = strlen(gMeta);
    if (length && gMeta[length - 1] != '\n') gMeta[length - 1] = '\n';

    _dyld_register_func_for_add_image(rg_image_added);

    if (NSThread.isMainThread) rg_alt_stack();
    else dispatch_async(dispatch_get_main_queue(), ^{ rg_alt_stack(); });

    gPreviousException = NSGetUncaughtExceptionHandler();
    NSSetUncaughtExceptionHandler(rg_exception);

    struct sigaction action;
    memset(&action, 0, sizeof(action));
    action.sa_sigaction = rg_signal;
    action.sa_flags = SA_SIGINFO | SA_ONSTACK;
    sigemptyset(&action.sa_mask);
    for (size_t i = 0; i < RG_SIGNAL_COUNT; i++) sigaction(kSignals[i], &action, &gPrevious[i]);
  });
}

static NSString *rg_signal_name(int sig) {
  switch (sig) {
    case SIGABRT: return @"SIGABRT";
    case SIGSEGV: return @"SIGSEGV";
    case SIGBUS: return @"SIGBUS";
    case SIGILL: return @"SIGILL";
    case SIGFPE: return @"SIGFPE";
    case SIGTRAP: return @"SIGTRAP";
    case SIGSYS: return @"SIGSYS";
    default: return [NSString stringWithFormat:@"Signal %d", sig];
  }
}

static NSString *rg_signal_text(int sig, NSString *address) {
  switch (sig) {
    case SIGABRT: return @"The app was aborted";
    case SIGSEGV: return [NSString stringWithFormat:@"Invalid memory access at %@", address];
    case SIGBUS: return [NSString stringWithFormat:@"Bad memory address %@", address];
    case SIGILL: return @"Illegal instruction";
    case SIGFPE: return @"Arithmetic error";
    case SIGTRAP: return @"Runtime check failed";
    case SIGSYS: return @"Invalid system call";
    default: return @"";
  }
}

static NSString *rg_unescape(NSString *text) {
  if (![text containsString:@"\\"]) return text;
  NSMutableString *out = [NSMutableString new];
  for (NSUInteger i = 0; i < text.length; i++) {
    unichar c = [text characterAtIndex:i];
    if (c == '\\' && i + 1 < text.length) {
      unichar next = [text characterAtIndex:++i];
      c = next == 'n' ? '\n' : next;
    }
    [out appendString:[NSString stringWithCharacters:&c length:1]];
  }
  return out;
}

static NSString *rg_demangle(const char *name) {
  if (!name || !*name || strcmp(name, "<redacted>") == 0) return nil;
  typedef char *(*SwiftDemangle)(const char *, size_t, char *, size_t *, uint32_t);
  typedef char *(*CxxDemangle)(const char *, char *, size_t *, int *);
  static SwiftDemangle swift;
  static CxxDemangle cxx;
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    swift = (SwiftDemangle)dlsym(RTLD_DEFAULT, "swift_demangle");
    cxx = (CxxDemangle)dlsym(RTLD_DEFAULT, "__cxa_demangle");
  });
  char *plain = NULL;
  if (swift && (strncmp(name, "$s", 2) == 0 || strncmp(name, "$S", 2) == 0 || strncmp(name, "_T", 2) == 0)) {
    plain = swift(name, strlen(name), NULL, NULL, 0);
  } else if (cxx && strncmp(name, "_Z", 2) == 0) {
    int status = 0;
    plain = cxx(name, NULL, NULL, &status);
  }
  NSString *out = @(plain ?: name);
  free(plain);
  return out;
}

static NSString *rg_symbol(NSData *uuid, uintptr_t offset, bool exact, uintptr_t *symbolOffset) {
  for (uint32_t i = 0; i < _dyld_image_count(); i++) {
    const struct mach_header_64 *header = (const struct mach_header_64 *)_dyld_get_image_header(i);
    if (!header || header->magic != MH_MAGIC_64) continue;
    const struct load_command *command = (const struct load_command *)(header + 1);
    for (uint32_t c = 0; c < header->ncmds; c++) {
      if (command->cmd == LC_UUID) {
        if (memcmp(((const struct uuid_command *)command)->uuid, uuid.bytes, 16) != 0) break;
        uintptr_t address = (uintptr_t)header + offset;
        Dl_info info;
        if (!dladdr((const void *)(exact ? address : address - 1), &info) || info.dli_fbase != (const void *)header || !info.dli_saddr) return nil;
        *symbolOffset = address - (uintptr_t)info.dli_saddr;
        return rg_demangle(info.dli_sname);
      }
      command = (const struct load_command *)((const char *)command + command->cmdsize);
    }
  }
  return nil;
}

static NSData *rg_uuid_data(NSString *hex) {
  NSMutableData *data = [NSMutableData dataWithLength:16];
  uint8_t *bytes = data.mutableBytes;
  if (hex.length != 32) return data;
  for (NSUInteger i = 0; i < 16; i++) {
    bytes[i] = (uint8_t)strtoul([hex substringWithRange:NSMakeRange(i * 2, 2)].UTF8String, NULL, 16);
  }
  return data;
}

static NSArray<NSString *> *rg_fields(NSString *line, NSUInteger count) {
  NSMutableArray<NSString *> *out = [NSMutableArray new];
  NSString *rest = line;
  while (out.count + 1 < count) {
    NSRange space = [rest rangeOfString:@" "];
    if (space.location == NSNotFound) break;
    [out addObject:[rest substringToIndex:space.location]];
    rest = [rest substringFromIndex:NSMaxRange(space)];
  }
  [out addObject:rest];
  while (out.count < count) [out addObject:@""];
  return out;
}

static NSString *rg_best_note(NSArray<NSArray<NSString *> *> *notes, NSDictionary<NSString *, NSDictionary *> *images) {
  NSString *best = nil;
  int bestRank = 0;
  for (NSArray<NSString *> *note in notes) {
    NSString *image = images[note[0]][@"name"] ?: @"";
    int rank = 2;
    if ([image hasPrefix:@"libswift"]) rank = 4;
    else if ([image hasPrefix:@"libc++abi"]) rank = 3;
    else if ([image hasPrefix:@"libsystem_c"] || [image hasPrefix:@"dyld"]) rank = 1;
    NSString *text = [rg_unescape(note[1]) stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
    if (!text.length || [text hasPrefix:@"CoreSimulator"]) continue;
    if (rank > bestRank) {
      bestRank = rank;
      best = text;
    }
  }
  return best.length ? best : nil;
}

static NSDictionary<NSString *, id> *rg_parse(NSString *text) {
  NSMutableDictionary<NSString *, NSMutableDictionary *> *images = [NSMutableDictionary new];
  NSMutableArray<NSArray<NSString *> *> *notes = [NSMutableArray new];
  NSMutableArray<NSMutableDictionary *> *threads = [NSMutableArray new];
  NSMutableArray<NSArray<NSString *> *> *signalLine = [NSMutableArray new];
  NSArray<NSString *> *meta = nil;
  NSString *exception = nil, *reason = nil;
  double date = NSDate.date.timeIntervalSince1970 * 1000;

  for (NSString *line in [text componentsSeparatedByString:@"\n"]) {
    if (line.length < 2) continue;
    NSString *rest = [line substringFromIndex:2];
    switch ([line characterAtIndex:0]) {
      case 'D': date = rest.doubleValue; break;
      case 'A': meta = [rest componentsSeparatedByString:@"\t"]; break;
      case 'S': [signalLine addObject:rg_fields(rest, 3)]; break;
      case 'E': exception = rg_unescape(rest); break;
      case 'R': reason = rg_unescape(rest); break;
      case 'N': [notes addObject:rg_fields(rest, 2)]; break;
      case 'T': {
        NSArray<NSString *> *fields = rg_fields(rest, 3);
        [threads addObject:[@{@"id": @(fields[0].integerValue), @"crashed": @(fields[1].boolValue),
                              @"name": rg_unescape(fields[2]), @"frames": [NSMutableArray new]} mutableCopy]];
        break;
      }
      case 'F': [threads.lastObject[@"frames"] addObject:rg_fields(rest, 3)]; break;
      case 'I': {
        NSArray<NSString *> *fields = rg_fields(rest, 4);
        NSString *path = rg_unescape(fields[3]);
        BOOL system = [path containsString:@"/System/Library/"] || [path containsString:@"/usr/lib/"];
        images[fields[0]] = [@{@"name": path.lastPathComponent, @"base": fields[1], @"uuid": fields[2], @"app": @(!system)} mutableCopy];
        break;
      }
      default: break;
    }
  }
  if (!threads.count || (!exception && !signalLine.count)) return nil;

  NSMutableDictionary<NSString *, NSDictionary *> *cache = [NSMutableDictionary new];
  NSMutableString *stack = [NSMutableString new];
  NSString *crashedName = @"";
  for (NSMutableDictionary *thread in threads) {
    BOOL crashed = [thread[@"crashed"] boolValue];
    if (crashed) crashedName = [thread[@"name"] length] ? thread[@"name"] : [NSString stringWithFormat:@"Thread %@", thread[@"id"]];
    NSMutableArray *frames = [NSMutableArray new];
    for (NSArray<NSString *> *raw in thread[@"frames"]) {
      NSString *key = [raw componentsJoinedByString:@" "];
      NSDictionary *frame = cache[key];
      if (!frame) {
        NSDictionary *image = images[raw[0]];
        uintptr_t pc = strtoull(raw[2].UTF8String, NULL, 16);
        NSMutableDictionary *next = [@{@"address": [@"0x" stringByAppendingString:raw[2]], @"image": image[@"name"] ?: @"???",
                                       @"app": image[@"app"] ?: @NO} mutableCopy];
        if (image) {
          uintptr_t base = strtoull([image[@"base"] UTF8String], NULL, 16);
          uintptr_t offset = 0;
          NSString *symbol = rg_symbol(rg_uuid_data(image[@"uuid"]), pc - base, raw[1].boolValue, &offset);
          if (symbol) {
            next[@"symbol"] = symbol;
            next[@"offset"] = @(offset);
          }
        }
        frame = next;
        cache[key] = frame;
      }
      if (crashed) {
        NSString *symbol = frame[@"symbol"] ? [NSString stringWithFormat:@"%@ + %@", frame[@"symbol"], frame[@"offset"]] : @"";
        [stack appendFormat:@"%-3lu %@  %@  %@\n", (unsigned long)frames.count, frame[@"image"], frame[@"address"], symbol];
      }
      [frames addObject:frame];
    }
    thread[@"frames"] = frames;
  }

  NSMutableArray *imageList = [NSMutableArray new];
  for (NSString *key in images) {
    NSMutableDictionary *image = images[key];
    image[@"base"] = [@"0x" stringByAppendingString:image[@"base"]];
    [imageList addObject:image];
  }

  NSMutableDictionary *crash = [@{@"type": exception ? @"exception" : @"signal", @"platform": @"apple", @"thread": crashedName,
                                  @"threads": threads, @"images": imageList} mutableCopy];
  if (meta.count == 5) {
    crash[@"bundle"] = meta[0];
    crash[@"version"] = meta[1];
    crash[@"build"] = meta[2];
    crash[@"os"] = meta[3];
#if defined(__arm64__)
    crash[@"arch"] = @"arm64";
#else
    crash[@"arch"] = @"x86_64";
#endif
  }

  NSString *name = exception, *message = reason ?: @"";
  if (!exception) {
    int sig = signalLine[0][0].intValue;
    NSString *address = [@"0x" stringByAppendingString:signalLine[0][2]];
    name = rg_signal_name(sig);
    message = rg_best_note(notes, images) ?: rg_signal_text(sig, address);
    crash[@"signal"] = name;
    crash[@"code"] = @(signalLine[0][1].intValue);
    if (sig == SIGSEGV || sig == SIGBUS) crash[@"address"] = address;
  }
  return @{@"t": @"error", @"kind": @"crash", @"ts": @(date), @"name": name, @"msg": message, @"stack": stack, @"previous": @YES, @"crash": crash};
}

NSDictionary<NSString *, id> *RGCrashTake(NSString *path) {
  NSData *data = [NSData dataWithContentsOfFile:path];
  if (!data) return nil;
  [NSFileManager.defaultManager removeItemAtPath:path error:nil];
  NSString *text = [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding] ?: [[NSString alloc] initWithData:data encoding:NSISOLatin1StringEncoding];
  @try {
    return rg_parse(text ?: @"");
  } @catch (NSException *error) {
    return nil;
  }
}
