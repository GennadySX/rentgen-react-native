#import "RGHighlighter.h"

@implementation RGHighlighter {
  UIView *_overlay;
  UILabel *_label;
}

static UIWindow *RGKeyWindow(void) {
  for (UIScene *scene in UIApplication.sharedApplication.connectedScenes) {
    if (![scene isKindOfClass:[UIWindowScene class]]) continue;
    if (scene.activationState != UISceneActivationStateForegroundActive) continue;
    for (UIWindow *window in ((UIWindowScene *)scene).windows) {
      if (window.isKeyWindow) return window;
    }
  }
  for (UIScene *scene in UIApplication.sharedApplication.connectedScenes) {
    if (![scene isKindOfClass:[UIWindowScene class]]) continue;
    UIWindow *first = ((UIWindowScene *)scene).windows.firstObject;
    if (first) return first;
  }
  return nil;
}

- (UIView *)overlay {
  if (!_overlay) {
    UIColor *accent = [UIColor colorWithRed:0.16 green:0.72 blue:0.8 alpha:1];
    _overlay = [UIView new];
    _overlay.userInteractionEnabled = NO;
    _overlay.backgroundColor = [accent colorWithAlphaComponent:0.18];
    _overlay.layer.borderColor = accent.CGColor;
    _overlay.layer.borderWidth = 2;
    _label = [UILabel new];
    _label.font = [UIFont monospacedDigitSystemFontOfSize:10 weight:UIFontWeightSemibold];
    _label.textColor = UIColor.whiteColor;
    _label.backgroundColor = accent;
    _label.textAlignment = NSTextAlignmentCenter;
    [_overlay addSubview:_label];
  }
  return _overlay;
}

- (void)showFrame:(CGRect)frame {
  UIWindow *window = RGKeyWindow();
  if (!window) return;
  UIView *overlay = [self overlay];
  if (overlay.superview != window) [window addSubview:overlay];
  [window bringSubviewToFront:overlay];
  overlay.frame = frame;
  _label.text = [NSString stringWithFormat:@" %.0f × %.0f ", frame.size.width, frame.size.height];
  [_label sizeToFit];
  CGFloat top = frame.origin.y >= 16 ? -16 : frame.size.height;
  _label.frame = CGRectMake(0, top, _label.bounds.size.width, 16);
  overlay.clipsToBounds = NO;
  overlay.hidden = NO;
}

- (void)hide {
  [_overlay removeFromSuperview];
}

@end
