#import "RGLocation.h"
#import <objc/message.h>
#import <objc/runtime.h>

typedef struct {
  double latitude;
  double longitude;
} RGLCoordinate;

typedef NS_OPTIONS(NSUInteger, RGLMode) {
  RGLModeUpdates = 1 << 0,
  RGLModeSignificant = 1 << 1,
};

typedef void (*RGLAction)(id, SEL);
typedef id (*RGLGetter)(id, SEL);
typedef double (*RGLNumber)(id, SEL);
typedef int (*RGLStatus)(id, SEL);
typedef double (*RGLDistance)(id, SEL, id);
typedef void (*RGLDeliver)(id, SEL, id, NSArray *);
typedef id (*RGLInit)(__attribute__((ns_consumed)) id, SEL, RGLCoordinate, double, double, double, double, double, NSDate *) __attribute__((ns_returns_retained));

static NSObject *gGuard;
static Class gManagerClass;
static NSMapTable<id, NSNumber *> *gManagers;
static NSMapTable<id, id> *gDelivered;
static NSDictionary<NSString *, NSValue *> *gOriginals;
static NSTimer *gTimer;
static BOOL gActive;
static RGLCoordinate gPoint;
static double gAltitude, gAccuracy, gSpeed, gCourse;

static void rgl_original(id manager, NSString *name) {
  IMP original = (IMP)gOriginals[name].pointerValue;
  if (original) ((RGLAction)original)(manager, NSSelectorFromString(name));
}

static BOOL rgl_active(void) {
  @synchronized(gGuard) {
    return gActive;
  }
}

static id rgl_location(void) {
  Class type = NSClassFromString(@"CLLocation");
  SEL selector = NSSelectorFromString(@"initWithCoordinate:altitude:horizontalAccuracy:verticalAccuracy:course:speed:timestamp:");
  if (!type || ![type instancesRespondToSelector:selector]) return nil;
  @synchronized(gGuard) {
    return ((RGLInit)objc_msgSend)([type alloc], selector, gPoint, gAltitude, gAccuracy, gAccuracy, gCourse, gSpeed, [NSDate date]);
  }
}

static BOOL rgl_authorized(id manager) {
  SEL selector = NSSelectorFromString(@"authorizationStatus");
  int status = 0;
  if ([manager respondsToSelector:selector]) status = ((RGLStatus)objc_msgSend)(manager, selector);
  else if ([[manager class] respondsToSelector:selector]) status = ((RGLStatus)objc_msgSend)([manager class], selector);
  return status >= 3;
}

static void rgl_deliver(id manager, id location) {
  SEL getter = NSSelectorFromString(@"delegate");
  SEL callback = NSSelectorFromString(@"locationManager:didUpdateLocations:");
  id delegate = [manager respondsToSelector:getter] ? ((RGLGetter)objc_msgSend)(manager, getter) : nil;
  if ([delegate respondsToSelector:callback]) ((RGLDeliver)objc_msgSend)(delegate, callback, manager, @[location]);
}

static BOOL rgl_moved(id manager, id location, NSUInteger mode) {
  id last = nil;
  @synchronized(gGuard) {
    last = [gDelivered objectForKey:manager];
  }
  if (!last) return YES;
  double filter = 500;
  if (mode & RGLModeUpdates) {
    SEL selector = NSSelectorFromString(@"distanceFilter");
    filter = [manager respondsToSelector:selector] ? ((RGLNumber)objc_msgSend)(manager, selector) : -1;
  }
  return filter <= 0 || ((RGLDistance)objc_msgSend)(location, NSSelectorFromString(@"distanceFromLocation:"), last) >= filter;
}

static void rgl_tick(void) {
  if (!rgl_active()) return;
  id location = rgl_location();
  if (!location) return;
  NSMutableArray *managers = [NSMutableArray new];
  @synchronized(gGuard) {
    for (id manager in gManagers) [managers addObject:@[manager, [gManagers objectForKey:manager]]];
  }
  for (NSArray *entry in managers) {
    id manager = entry[0];
    NSUInteger mode = [entry[1] unsignedIntegerValue];
    if (!rgl_authorized(manager)) continue;
    if (mode & RGLModeUpdates) rgl_original(manager, @"stopUpdatingLocation");
    if (mode & RGLModeSignificant) rgl_original(manager, @"stopMonitoringSignificantLocationChanges");
    if (!rgl_moved(manager, location, mode)) continue;
    @synchronized(gGuard) {
      [gDelivered setObject:location forKey:manager];
    }
    rgl_deliver(manager, location);
  }
}

static BOOL rgl_begin(id manager, NSUInteger mode) {
  BOOL active;
  @synchronized(gGuard) {
    [gManagers setObject:@([gManagers objectForKey:manager].unsignedIntegerValue | mode) forKey:manager];
    [gDelivered removeObjectForKey:manager];
    active = gActive;
  }
  if (!active || !rgl_authorized(manager)) return NO;
  dispatch_async(dispatch_get_main_queue(), ^{
    rgl_tick();
  });
  return YES;
}

static void rgl_end(id manager, NSUInteger mode) {
  @synchronized(gGuard) {
    NSUInteger left = [gManagers objectForKey:manager].unsignedIntegerValue & ~mode;
    if (left) [gManagers setObject:@(left) forKey:manager];
    else [gManagers removeObjectForKey:manager];
  }
}

static BOOL rgl_once(id manager) {
  if (!rgl_active() || !rgl_authorized(manager)) return NO;
  dispatch_async(dispatch_get_main_queue(), ^{
    id location = rgl_active() ? rgl_location() : nil;
    if (location) rgl_deliver(manager, location);
    else rgl_original(manager, @"requestLocation");
  });
  return YES;
}

static void rgl_hook(NSMutableDictionary *originals, NSString *name, id block) {
  SEL selector = NSSelectorFromString(name);
  Method method = class_getInstanceMethod(gManagerClass, selector);
  if (!method) return;
  IMP original = method_getImplementation(method);
  originals[name] = [NSValue valueWithPointer:(void *)original];
  gOriginals = [originals copy];
  IMP replacement = imp_implementationWithBlock(block);
  if (!class_addMethod(gManagerClass, selector, replacement, method_getTypeEncoding(method))) method_setImplementation(method, replacement);
}

static BOOL rgl_install(Class type) {
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    gGuard = [NSObject new];
  });
  @synchronized(gGuard) {
    if (gManagerClass) return YES;
    if (!type) return NO;
    gManagerClass = type;
    NSPointerFunctionsOptions keys = NSPointerFunctionsWeakMemory | NSPointerFunctionsObjectPointerPersonality;
    gManagers = [NSMapTable mapTableWithKeyOptions:keys valueOptions:NSPointerFunctionsStrongMemory];
    gDelivered = [NSMapTable mapTableWithKeyOptions:keys valueOptions:NSPointerFunctionsStrongMemory];
    NSMutableDictionary *originals = [NSMutableDictionary new];
    rgl_hook(originals, @"startUpdatingLocation", ^(id manager) {
      if (!rgl_begin(manager, RGLModeUpdates)) rgl_original(manager, @"startUpdatingLocation");
    });
    rgl_hook(originals, @"stopUpdatingLocation", ^(id manager) {
      rgl_end(manager, RGLModeUpdates);
      rgl_original(manager, @"stopUpdatingLocation");
    });
    rgl_hook(originals, @"startMonitoringSignificantLocationChanges", ^(id manager) {
      if (!rgl_begin(manager, RGLModeSignificant)) rgl_original(manager, @"startMonitoringSignificantLocationChanges");
    });
    rgl_hook(originals, @"stopMonitoringSignificantLocationChanges", ^(id manager) {
      rgl_end(manager, RGLModeSignificant);
      rgl_original(manager, @"stopMonitoringSignificantLocationChanges");
    });
    rgl_hook(originals, @"requestLocation", ^(id manager) {
      if (!rgl_once(manager)) rgl_original(manager, @"requestLocation");
    });
    rgl_hook(originals, @"location", ^id(id manager) {
      id location = rgl_active() && rgl_authorized(manager) ? rgl_location() : nil;
      if (location) return location;
      IMP original = (IMP)gOriginals[@"location"].pointerValue;
      return original ? ((RGLGetter)original)(manager, NSSelectorFromString(@"location")) : nil;
    });
    return YES;
  }
}

static NSString *rgl_set(double latitude, double longitude, double altitude, double accuracy, double speed, double course) {
  if (!rgl_install(NSClassFromString(@"CLLocationManager"))) return @"This app does not use CoreLocation";
  if (!(fabs(latitude) <= 90 && fabs(longitude) <= 180)) return @"Invalid coordinates";
  @synchronized(gGuard) {
    gPoint = (RGLCoordinate){latitude, longitude};
    gAltitude = altitude;
    gAccuracy = accuracy;
    gSpeed = speed;
    gCourse = course;
    gActive = YES;
  }
  dispatch_async(dispatch_get_main_queue(), ^{
    if (!rgl_active()) return;
    if (!gTimer) {
      gTimer = [NSTimer timerWithTimeInterval:1 repeats:YES block:^(NSTimer *timer) {
        rgl_tick();
      }];
      [NSRunLoop.mainRunLoop addTimer:gTimer forMode:NSRunLoopCommonModes];
    }
    rgl_tick();
  });
  return nil;
}

static void rgl_clear(void) {
  if (!rgl_install(NSClassFromString(@"CLLocationManager"))) return;
  NSMutableArray *managers = [NSMutableArray new];
  @synchronized(gGuard) {
    if (!gActive) return;
    gActive = NO;
    [gDelivered removeAllObjects];
    for (id manager in gManagers) [managers addObject:@[manager, [gManagers objectForKey:manager]]];
  }
  dispatch_async(dispatch_get_main_queue(), ^{
    if (rgl_active()) return;
    [gTimer invalidate];
    gTimer = nil;
    for (NSArray *entry in managers) {
      NSUInteger mode = [entry[1] unsignedIntegerValue];
      if (mode & RGLModeUpdates) rgl_original(entry[0], @"startUpdatingLocation");
      if (mode & RGLModeSignificant) rgl_original(entry[0], @"startMonitoringSignificantLocationChanges");
    }
  });
}

void RGLocationInstall(void) {
  rgl_install(NSClassFromString(@"CLLocationManager"));
}

NSString *RGLocationSet(double latitude, double longitude, double altitude, double accuracy, double speed, double course) {
  return rgl_set(latitude, longitude, altitude, accuracy, speed, course);
}

void RGLocationClear(void) {
  rgl_clear();
}
