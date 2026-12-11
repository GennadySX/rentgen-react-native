#import "RGViewCounter.h"
#import <UIKit/UIKit.h>

static void RGCountViews(UIView *view, NSUInteger *views) {
  (*views)++;
  for (UIView *sub in view.subviews) RGCountViews(sub, views);
}

static void RGCountLayers(CALayer *layer, NSUInteger *layers) {
  (*layers)++;
  for (CALayer *sub in layer.sublayers) RGCountLayers(sub, layers);
}

static NSArray<UIWindow *> *RGWindows(void) {
  NSMutableArray<UIWindow *> *windows = [NSMutableArray new];
  if (@available(iOS 13.0, *)) {
    for (UIScene *scene in [UIApplication sharedApplication].connectedScenes) {
      if ([scene isKindOfClass:[UIWindowScene class]]) [windows addObjectsFromArray:((UIWindowScene *)scene).windows];
    }
  }
  if (windows.count == 0) {
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wdeprecated-declarations"
    [windows addObjectsFromArray:[UIApplication sharedApplication].windows];
#pragma clang diagnostic pop
  }
  return windows;
}

RGViewCount RGCountVisibleViews(void) {
  RGViewCount count = {0, 0};
  for (UIWindow *window in RGWindows()) {
    if (window.hidden) continue;
    RGCountViews(window, &count.views);
    RGCountLayers(window.layer, &count.layers);
  }
  return count;
}
