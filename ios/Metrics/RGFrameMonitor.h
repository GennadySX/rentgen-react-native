#import <Foundation/Foundation.h>

@interface RGFrameMonitor : NSObject

- (void)start;
- (void)stop;
- (NSDictionary<NSString *, NSNumber *> *)drain;

@end
