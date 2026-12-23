#import <Foundation/Foundation.h>

@interface RGSpeedTest : NSObject <NSURLSessionDataDelegate>
- (void)measure:(NSString *)step done:(void (^)(NSNumber *value, NSString *error))done;
@end
