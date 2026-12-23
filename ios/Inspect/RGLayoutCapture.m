#import "RGLayoutCapture.h"
#import <objc/message.h>

static const CFTimeInterval RGSliceSeconds = 0.008;
static const CGFloat RGMaxPixels = 1600000;
static const NSUInteger RGMaxKnown = 4000;

@interface RGLayoutItem : NSObject
@property (nonatomic, weak) UIView *view;
@property (nonatomic, strong) NSNumber *tag;
@property (nonatomic) CGRect frame;
@property (nonatomic, copy) NSString *image;
@end

@implementation RGLayoutItem
@end

static NSNumber *RGReactTag(UIView *view, NSSet<NSNumber *> *tags) {
  static SEL selector;
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    selector = NSSelectorFromString(@"reactTag");
  });
  if ([view respondsToSelector:selector]) {
    id tag = ((id(*)(id, SEL))objc_msgSend)(view, selector);
    if ([tag isKindOfClass:[NSNumber class]] && [tags containsObject:tag]) return tag;
  }
  NSNumber *tag = @(view.tag);
  return [tags containsObject:tag] ? tag : nil;
}

static BOOL RGNeedsScreenCrop(UIView *view, NSSet<NSNumber *> *tags) {
  static NSArray<Class> *kinds;
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    NSMutableArray *found = [NSMutableArray new];
    for (NSString *name in @[ @"UIVisualEffectView", @"WKWebView", @"MTKView", @"MKMapView", @"SCNView", @"SKView" ]) {
      Class kind = NSClassFromString(name);
      if (kind) [found addObject:kind];
    }
    kinds = found;
  });
  for (Class kind in kinds) {
    if ([view isKindOfClass:kind]) return YES;
  }
  for (NSString *name in @[ @"CAMetalLayer", @"AVPlayerLayer", @"AVSampleBufferDisplayLayer", @"AVCaptureVideoPreviewLayer" ]) {
    Class kind = NSClassFromString(name);
    if (kind && [view.layer isKindOfClass:kind]) return YES;
  }
  for (UIView *child in view.subviews) {
    if (!child.hidden && !RGReactTag(child, tags) && RGNeedsScreenCrop(child, tags)) return YES;
  }
  return NO;
}

static NSArray<UIWindow *> *RGVisibleWindows(void) {
  NSMutableArray<UIWindow *> *out = [NSMutableArray new];
  for (UIScene *scene in UIApplication.sharedApplication.connectedScenes) {
    if (![scene isKindOfClass:[UIWindowScene class]]) continue;
    for (UIWindow *window in ((UIWindowScene *)scene).windows) {
      if (!window.hidden && window.alpha > 0.01) [out addObject:window];
    }
  }
  [out sortUsingComparator:^NSComparisonResult(UIWindow *a, UIWindow *b) {
    if (a.windowLevel == b.windowLevel) return NSOrderedSame;
    return a.windowLevel < b.windowLevel ? NSOrderedAscending : NSOrderedDescending;
  }];
  return out;
}

static CGContextRef RGCreateContext(CGSize size, CGFloat scale) {
  size_t width = (size_t)MAX(1, ceil(size.width * scale));
  size_t height = (size_t)MAX(1, ceil(size.height * scale));
  CGColorSpaceRef space = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
  CGContextRef context = CGBitmapContextCreate(NULL, width, height, 8, width * 4, space,
                                               kCGImageAlphaPremultipliedFirst | kCGBitmapByteOrder32Little);
  CGColorSpaceRelease(space);
  if (!context) return NULL;
  CGContextTranslateCTM(context, 0, height);
  CGContextScaleCTM(context, scale, -scale);
  return context;
}

static NSString *RGHashContext(CGContextRef context, BOOL *empty, BOOL *opaque) {
  const uint32_t *pixels = CGBitmapContextGetData(context);
  size_t width = CGBitmapContextGetWidth(context);
  size_t height = CGBitmapContextGetHeight(context);
  size_t count = width * height;
  uint64_t hash = 14695981039346656037ULL ^ ((uint64_t)width << 32 | height);
  uint32_t any = 0;
  uint32_t all = 0xFF000000;
  for (size_t i = 0; i < count; i++) {
    uint32_t pixel = pixels[i];
    any |= pixel;
    all &= pixel;
    hash = (hash ^ pixel) * 1099511628211ULL;
  }
  *empty = (any & 0xFF000000) == 0;
  *opaque = (all & 0xFF000000) == 0xFF000000;
  return [NSString stringWithFormat:@"%016llx", hash];
}

static BOOL RGLayerDraws(CALayer *layer, NSSet<CALayer *> *children) {
  if (layer.hidden) return NO;
  if (layer.contents || layer.borderWidth > 0 || layer.shadowOpacity > 0) return YES;
  if (layer.backgroundColor && CGColorGetAlpha(layer.backgroundColor) > 0) return YES;
  if (layer.class != [CALayer class] && ![NSStringFromClass(layer.class) isEqualToString:@"CATransformLayer"]) return YES;
  for (CALayer *sub in layer.sublayers) {
    if (![children containsObject:sub] && RGLayerDraws(sub, children)) return YES;
  }
  return NO;
}

@implementation RGLayoutCapture {
  NSMutableSet<NSString *> *_known;
  NSString *_directory;
  dispatch_queue_t _queue;
  BOOL _busy;
  NSSet<NSNumber *> *_tags;
}

- (instancetype)init {
  if (self = [super init]) {
    _known = [NSMutableSet new];
    _directory = [NSTemporaryDirectory() stringByAppendingPathComponent:@"rentgen-layout"];
    _queue = dispatch_queue_create("dev.rentgen.layout", dispatch_queue_attr_make_with_qos_class(DISPATCH_QUEUE_SERIAL, QOS_CLASS_UTILITY, 0));
  }
  return self;
}

- (void)captureWithOptions:(NSDictionary *)options completion:(RGLayoutCaptureDone)completion {
  if (_busy) {
    completion(@{ @"error": @"busy" });
    return;
  }
  _busy = YES;
  _tags = [NSSet setWithArray:options[@"tags"] ?: @[]];
  BOOL layers = [options[@"layers"] boolValue];
  BOOL files = NO;
#if TARGET_OS_SIMULATOR
  files = [options[@"files"] boolValue];
#endif
  CGFloat limit = MAX(0.5, MIN([options[@"scale"] doubleValue] ?: 1, UIScreen.mainScreen.scale));
  if ([options[@"reset"] boolValue]) {
    dispatch_async(_queue, ^{
      [self->_known removeAllObjects];
      [NSFileManager.defaultManager removeItemAtPath:self->_directory error:nil];
    });
  }

  CGRect bounds = UIScreen.mainScreen.bounds;
  NSArray<UIWindow *> *windows = RGVisibleWindows();
  NSMutableArray<RGLayoutItem *> *items = [NSMutableArray new];
  for (UIWindow *window in windows) [self collect:window window:window visible:YES into:items];

  NSMutableDictionary<NSString *, NSString *> *images = [NSMutableDictionary new];
  dispatch_group_t group = dispatch_group_create();
  __block NSString *screenImage = nil;

  CGContextRef screen = RGCreateContext(bounds.size, limit);
  if (screen) {
    UIGraphicsPushContext(screen);
    for (UIWindow *window in windows) [window drawViewHierarchyInRect:window.frame afterScreenUpdates:NO];
    UIGraphicsPopContext();
    dispatch_group_async(group, _queue, ^{
      if (self->_known.count > RGMaxKnown) {
        [self->_known removeAllObjects];
        [NSFileManager.defaultManager removeItemAtPath:self->_directory error:nil];
      }
      screenImage = [self store:screen photo:YES files:files images:images];
      CGContextRelease(screen);
    });
  }

  void (^finish)(void) = ^{
    dispatch_group_notify(group, dispatch_get_main_queue(), ^{
      self->_busy = NO;
      NSMutableArray *nodes = [NSMutableArray arrayWithCapacity:items.count];
      for (RGLayoutItem *item in items) {
        CGRect f = item.frame;
        NSMutableArray *node = [NSMutableArray arrayWithObjects:item.tag, @(round(f.origin.x * 10) / 10), @(round(f.origin.y * 10) / 10),
                                                               @(round(f.size.width * 10) / 10), @(round(f.size.height * 10) / 10), nil];
        if (item.image) [node addObject:item.image];
        [nodes addObject:node];
      }
      NSMutableDictionary *out = [NSMutableDictionary new];
      out[@"screen"] = @{ @"width": @(bounds.size.width), @"height": @(bounds.size.height), @"scale": @(UIScreen.mainScreen.scale) };
      out[@"rect"] = @[ @0, @0, @(bounds.size.width), @(bounds.size.height) ];
      out[@"image"] = screenImage ?: @"";
      out[@"nodes"] = nodes;
      out[@"images"] = images;
      out[@"dir"] = files ? self->_directory : @"";
      completion(out);
    });
  };

  if (!layers) {
    finish();
    return;
  }
  [self render:items from:0 bounds:bounds scale:limit files:files images:images group:group done:finish];
}

- (void)collect:(UIView *)view window:(UIWindow *)window visible:(BOOL)visible into:(NSMutableArray<RGLayoutItem *> *)items {
  BOOL shown = visible && !view.hidden && view.alpha > 0.01;
  if (!shown) return;
  NSNumber *tag = RGReactTag(view, _tags);
  if (tag) {
    RGLayoutItem *item = [RGLayoutItem new];
    item.view = view;
    item.tag = tag;
    CGRect frame = [view convertRect:view.bounds toView:nil];
    item.frame = CGRectOffset(frame, window.frame.origin.x, window.frame.origin.y);
    [items addObject:item];
  }
  for (UIView *child in view.subviews) [self collect:child window:window visible:shown into:items];
}

- (void)render:(NSArray<RGLayoutItem *> *)items
          from:(NSUInteger)start
        bounds:(CGRect)bounds
         scale:(CGFloat)scale
         files:(BOOL)files
        images:(NSMutableDictionary<NSString *, NSString *> *)images
         group:(dispatch_group_t)group
          done:(void (^)(void))done {
  CFTimeInterval deadline = CACurrentMediaTime() + RGSliceSeconds;
  NSUInteger index = start;
  while (index < items.count) {
    RGLayoutItem *item = items[index++];
    UIView *view = item.view;
    if (view.window && CGRectIntersectsRect(item.frame, bounds)) {
      if (RGNeedsScreenCrop(view, _tags)) {
        item.image = @"crop";
        continue;
      }
      CGContextRef context = [self createDrawing:view scale:scale];
      if (context) {
        dispatch_group_async(group, _queue, ^{
          item.image = [self store:context photo:NO files:files images:images];
          CGContextRelease(context);
        });
      }
    }
    if (CACurrentMediaTime() > deadline) break;
  }
  if (index >= items.count) {
    done();
    return;
  }
  dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.008 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
    [self render:items from:index bounds:bounds scale:scale files:files images:images group:group done:done];
  });
}

- (void)children:(UIView *)view into:(NSMutableSet<CALayer *> *)layers {
  for (UIView *child in view.subviews) {
    if (RGReactTag(child, _tags)) [layers addObject:child.layer];
    else [self children:child into:layers];
  }
}

- (CGContextRef)createDrawing:(UIView *)view scale:(CGFloat)limit {
  CGSize size = view.bounds.size;
  if (size.width < 0.5 || size.height < 0.5) return NULL;
  NSMutableSet<CALayer *> *children = [NSMutableSet new];
  [self children:view into:children];
  if (!RGLayerDraws(view.layer, children)) return NULL;
  CGFloat area = size.width * size.height;
  CGFloat scale = MIN(limit, sqrt(RGMaxPixels / area));
  CGContextRef context = RGCreateContext(size, scale);
  if (!context) return NULL;
  CGContextTranslateCTM(context, -view.bounds.origin.x, -view.bounds.origin.y);
  NSMutableArray<CALayer *> *hidden = [NSMutableArray new];
  [CATransaction begin];
  [CATransaction setDisableActions:YES];
  for (CALayer *layer in children) {
    if (layer.hidden) continue;
    layer.hidden = YES;
    [hidden addObject:layer];
  }
  @try {
    [view.layer renderInContext:context];
  } @catch (NSException *exception) {
  }
  for (CALayer *layer in hidden) layer.hidden = NO;
  [CATransaction commit];
  return context;
}

- (NSString *)store:(CGContextRef)context photo:(BOOL)photo files:(BOOL)files images:(NSMutableDictionary<NSString *, NSString *> *)images {
  BOOL empty = NO;
  BOOL opaque = NO;
  NSString *hash = RGHashContext(context, &empty, &opaque);
  if (empty) return nil;
  if ([_known containsObject:hash]) return hash;
  CGImageRef image = CGBitmapContextCreateImage(context);
  if (!image) return nil;
  UIImage *wrapped = [UIImage imageWithCGImage:image];
  NSData *data = photo || opaque ? UIImageJPEGRepresentation(wrapped, photo ? 0.7 : 0.8) : UIImagePNGRepresentation(wrapped);
  CGImageRelease(image);
  if (!data) return nil;
  if (files) {
    [NSFileManager.defaultManager createDirectoryAtPath:_directory withIntermediateDirectories:YES attributes:nil error:nil];
    if (![data writeToFile:[_directory stringByAppendingPathComponent:hash] atomically:YES]) return nil;
    images[hash] = @"";
  } else {
    images[hash] = [data base64EncodedStringWithOptions:0];
  }
  [_known addObject:hash];
  return hash;
}

@end
