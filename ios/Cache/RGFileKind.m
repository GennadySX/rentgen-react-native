#import "RGFileKind.h"

static NSDictionary<NSString *, NSString *> *RGKindsByExtension(void) {
  static NSDictionary *kinds;
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    kinds = @{
      @"png": @"image", @"jpg": @"image", @"jpeg": @"image", @"gif": @"image", @"webp": @"image",
      @"heic": @"image", @"heif": @"image", @"bmp": @"image", @"svg": @"image", @"ico": @"image", @"avif": @"image",
      @"mp4": @"video", @"mov": @"video", @"m4v": @"video", @"webm": @"video", @"m3u8": @"video", @"ts": @"video",
      @"mp3": @"audio", @"m4a": @"audio", @"aac": @"audio", @"wav": @"audio", @"ogg": @"audio",
      @"json": @"data", @"xml": @"data", @"txt": @"data", @"html": @"data", @"plist": @"data",
      @"js": @"code", @"bundle": @"code", @"hbc": @"code", @"jsbundle": @"code",
      @"ttf": @"font", @"otf": @"font", @"woff": @"font", @"woff2": @"font",
      @"db": @"database", @"sqlite": @"database", @"realm": @"database", @"db-wal": @"database", @"db-shm": @"database",
      @"zip": @"archive", @"gz": @"archive", @"tar": @"archive",
      @"pdf": @"document",
    };
  });
  return kinds;
}

static NSString *RGImageMime(NSData *data) {
  if (data.length < 4) return nil;
  const uint8_t *b = data.bytes;
  NSUInteger n = data.length;
  if (b[0] == 0x89 && b[1] == 0x50 && b[2] == 0x4E && b[3] == 0x47) return @"image/png";
  if (b[0] == 0xFF && b[1] == 0xD8 && b[2] == 0xFF) return @"image/jpeg";
  if (b[0] == 0x47 && b[1] == 0x49 && b[2] == 0x46) return @"image/gif";
  if (n >= 12 && b[0] == 0x52 && b[1] == 0x49 && b[2] == 0x46 && b[3] == 0x46 && b[8] == 0x57 && b[9] == 0x45 && b[10] == 0x42 && b[11] == 0x50) return @"image/webp";
  if (n >= 12 && b[4] == 0x66 && b[5] == 0x74 && b[6] == 0x79 && b[7] == 0x70 && b[8] == 0x68 && b[9] == 0x65 && b[10] == 0x69) return @"image/heic";
  if (n >= 12 && b[4] == 0x66 && b[5] == 0x74 && b[6] == 0x79 && b[7] == 0x70 && b[8] == 0x61 && b[9] == 0x76 && b[10] == 0x69) return @"image/avif";
  if (b[0] == 0x42 && b[1] == 0x4D) return @"image/bmp";
  return nil;
}

static NSData *RGHeader(NSURL *url) {
  NSFileHandle *handle = [NSFileHandle fileHandleForReadingFromURL:url error:nil];
  if (!handle) return nil;
  NSData *data = [handle readDataOfLength:12];
  [handle closeFile];
  return data;
}

NSString *RGFileKind(NSURL *url, BOOL sniff) {
  NSString *kind = RGKindsByExtension()[url.pathExtension.lowercaseString];
  if (kind) return kind;
  if (sniff && RGImageMime(RGHeader(url))) return @"image";
  return @"other";
}

NSString *RGFileMime(NSURL *url) {
  return RGImageMime(RGHeader(url)) ?: @"application/octet-stream";
}

NSString *RGCacheOwner(NSString *relativePath) {
  static NSArray<NSArray<NSString *> *> *markers;
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    markers = @[
      @[@"com.hackemist.sdimagecache", @"SDWebImage"],
      @[@"sdimagecache", @"SDWebImage"],
      @[@"expo-image", @"expo-image"],
      @[@"fastimage", @"FastImage"],
      @[@"kingfisher", @"Kingfisher"],
      @[@"nuke", @"Nuke"],
      @[@"fsimagecache", @"React Native"],
      @[@"cache.db", @"URLCache"],
      @[@"fsrefcache", @"URLCache"],
      @[@"fscachedata", @"URLCache"],
      @[@"webkit", @"WebKit"],
      @[@"expo-file-system", @"expo-file-system"],
      @[@"exponentexperiencedata", @"Expo"],
      @[@"imagepicker", @"Image picker"],
      @[@"react-native-image", @"Image picker"],
      @[@"lottie", @"Lottie"],
      @[@"com.apple.", @"System"],
    ];
  });
  NSString *lower = relativePath.lowercaseString;
  for (NSArray<NSString *> *pair in markers) {
    if ([lower containsString:pair[0]]) return pair[1];
  }
  NSArray<NSString *> *parts = [relativePath componentsSeparatedByString:@"/"];
  return parts.count > 1 ? parts.firstObject : @"Files";
}
