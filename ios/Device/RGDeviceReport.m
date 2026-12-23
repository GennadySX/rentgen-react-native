#import "RGDeviceReport.h"
#import <Network/Network.h>
#import <UIKit/UIKit.h>
#import <arpa/inet.h>
#import <ifaddrs.h>
#import <mach/mach.h>
#import <net/if.h>
#import <net/if_dl.h>
#import <sys/utsname.h>
#import <unistd.h>

@implementation RGDeviceReport {
  nw_path_monitor_t _monitor;
  nw_path_t _path;
  BOOL _watchedBattery;
}

- (void)start {
  if (_monitor) return;
  UIDevice *device = [UIDevice currentDevice];
  _watchedBattery = device.batteryMonitoringEnabled;
  device.batteryMonitoringEnabled = YES;
  _monitor = nw_path_monitor_create();
  __weak RGDeviceReport *weakSelf = self;
  nw_path_monitor_set_queue(_monitor, dispatch_get_main_queue());
  nw_path_monitor_set_update_handler(_monitor, ^(nw_path_t path) {
    RGDeviceReport *report = weakSelf;
    if (report) report->_path = path;
  });
  nw_path_monitor_start(_monitor);
}

- (void)stop {
  if (!_monitor) return;
  nw_path_monitor_cancel(_monitor);
  _monitor = nil;
  _path = nil;
  [UIDevice currentDevice].batteryMonitoringEnabled = _watchedBattery;
}

- (NSDictionary *)read {
  NSProcessInfo *process = [NSProcessInfo processInfo];
  UIDevice *device = [UIDevice currentDevice];
  UIScreen *screen = [UIScreen mainScreen];
  NSDictionary *info = [NSBundle mainBundle].infoDictionary;
  NSString *simulated = process.environment[@"SIMULATOR_MODEL_IDENTIFIER"];
  struct utsname system;
  uname(&system);

  NSMutableDictionary *out = [@{
    @"manufacturer": @"Apple",
    @"model": process.environment[@"SIMULATOR_DEVICE_NAME"] ?: device.model,
    @"modelId": simulated ?: @(system.machine),
    @"simulator": simulated ? @YES : @NO,
    @"os": device.systemVersion,
#if defined(__x86_64__)
    @"arch": @"x86_64",
#else
    @"arch": @"arm64",
#endif
    @"cores": @(process.activeProcessorCount),
    @"locale": [[NSLocale currentLocale].localeIdentifier stringByReplacingOccurrencesOfString:@"_" withString:@"-"],
    @"timezone": [NSTimeZone localTimeZone].name,
    @"thermal": [self thermal:process.thermalState],
    @"memory": [self memory:process],
    @"screen": @{
      @"width": @(screen.nativeBounds.size.width),
      @"height": @(screen.nativeBounds.size.height),
      @"scale": @(screen.nativeScale),
      @"refresh": @(screen.maximumFramesPerSecond),
    },
    @"bundle": @{
      @"id": [NSBundle mainBundle].bundleIdentifier ?: @"",
      @"version": info[@"CFBundleShortVersionString"] ?: @"",
      @"build": info[@"CFBundleVersion"] ?: @"",
    },
  } mutableCopy];

  if (device.batteryLevel >= 0) {
    out[@"battery"] = @{
      @"level": @(lroundf(device.batteryLevel * 100)),
      @"state": [self battery:device.batteryState],
      @"lowPower": @(process.isLowPowerModeEnabled),
    };
  }
  [self addNetwork:out];
  return out;
}

- (NSString *)thermal:(NSProcessInfoThermalState)state {
  switch (state) {
    case NSProcessInfoThermalStateFair: return @"fair";
    case NSProcessInfoThermalStateSerious: return @"serious";
    case NSProcessInfoThermalStateCritical: return @"critical";
    default: return @"nominal";
  }
}

- (NSString *)battery:(UIDeviceBatteryState)state {
  switch (state) {
    case UIDeviceBatteryStateCharging: return @"charging";
    case UIDeviceBatteryStateFull: return @"full";
    case UIDeviceBatteryStateUnplugged: return @"unplugged";
    default: return @"unknown";
  }
}

- (NSDictionary *)memory:(NSProcessInfo *)process {
  NSMutableDictionary *out = [@{@"total": @((double)process.physicalMemory)} mutableCopy];
  vm_statistics64_data_t info;
  mach_msg_type_number_t count = HOST_VM_INFO64_COUNT;
  mach_port_t host = mach_host_self();
  if (host_statistics64(host, HOST_VM_INFO64, (host_info64_t)&info, &count) == KERN_SUCCESS) {
    out[@"free"] = @(((double)info.free_count + (double)info.inactive_count) * getpagesize());
  }
  mach_port_deallocate(mach_task_self(), host);
  return out;
}

- (void)addNetwork:(NSMutableDictionary *)out {
  double received = 0;
  double sent = 0;
  BOOL vpn = NO;
  NSMutableDictionary<NSString *, NSString *> *addresses = [NSMutableDictionary new];
  struct ifaddrs *head = NULL;
  if (getifaddrs(&head) == 0) {
    for (struct ifaddrs *item = head; item; item = item->ifa_next) {
      if (!item->ifa_addr) continue;
      NSString *name = @(item->ifa_name);
      if (item->ifa_addr->sa_family == AF_LINK && item->ifa_data && ([name hasPrefix:@"en"] || [name hasPrefix:@"pdp_ip"])) {
        const struct if_data *data = item->ifa_data;
        received += data->ifi_ibytes;
        sent += data->ifi_obytes;
      } else if (item->ifa_addr->sa_family == AF_INET) {
        char text[INET_ADDRSTRLEN];
        if (inet_ntop(AF_INET, &((struct sockaddr_in *)item->ifa_addr)->sin_addr, text, sizeof(text))) addresses[name] = @(text);
        if ([name hasPrefix:@"utun"] || [name hasPrefix:@"ppp"] || [name hasPrefix:@"ipsec"]) vpn = YES;
      }
    }
    freeifaddrs(head);
    out[@"traffic"] = @{@"rx": @(received), @"tx": @(sent)};
  }

  nw_path_t path = _path;
  if (!path) return;
  if (nw_path_get_status(path) != nw_path_status_satisfied) {
    out[@"network"] = @{@"type": @"none"};
    return;
  }
  NSString *type = @"other";
  if (nw_path_uses_interface_type(path, nw_interface_type_wifi)) type = @"wifi";
  else if (nw_path_uses_interface_type(path, nw_interface_type_cellular)) type = @"cellular";
  else if (nw_path_uses_interface_type(path, nw_interface_type_wired)) type = @"ethernet";
  NSMutableDictionary *network = [@{@"type": type, @"expensive": @(nw_path_is_expensive(path)), @"vpn": @(vpn)} mutableCopy];
  if (@available(iOS 13.0, *)) network[@"constrained"] = @(nw_path_is_constrained(path));
  network[@"ip"] = [type isEqualToString:@"cellular"] ? addresses[@"pdp_ip0"] : (addresses[@"en0"] ?: addresses[@"en1"]);
  out[@"network"] = network;
}

@end
