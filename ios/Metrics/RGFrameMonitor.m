#import "RGFrameMonitor.h"
#import <QuartzCore/QuartzCore.h>

static const double RGJankFactor = 1.5;

@implementation RGFrameMonitor {
  CADisplayLink *_link;
  NSUInteger _frames;
  NSUInteger _janky;
  CFTimeInterval _lastFrame;
  CFTimeInterval _windowStart;
}

- (void)start {
  if (_link) return;
  _frames = 0;
  _janky = 0;
  _lastFrame = 0;
  _windowStart = CACurrentMediaTime();
  _link = [CADisplayLink displayLinkWithTarget:self selector:@selector(tick:)];
  [_link addToRunLoop:[NSRunLoop mainRunLoop] forMode:NSRunLoopCommonModes];
}

- (void)stop {
  [_link invalidate];
  _link = nil;
}

- (void)tick:(CADisplayLink *)link {
  CFTimeInterval now = link.timestamp;
  if (_lastFrame > 0) {
    CFTimeInterval expected = link.targetTimestamp - link.timestamp;
    if (expected <= 0) expected = link.duration > 0 ? link.duration : 1.0 / 60.0;
    if (now - _lastFrame > expected * RGJankFactor) _janky++;
  }
  _lastFrame = now;
  _frames++;
}

- (NSDictionary<NSString *, NSNumber *> *)drain {
  CFTimeInterval now = CACurrentMediaTime();
  double seconds = MAX(now - _windowStart, 0.001);
  NSDictionary *window = _link ? @{
    @"uiFps": @(_frames / seconds),
    @"janky": @(_frames > 0 ? (double)_janky / (double)_frames * 100.0 : 0),
  } : @{};
  _frames = 0;
  _janky = 0;
  _windowStart = now;
  return window;
}

@end
