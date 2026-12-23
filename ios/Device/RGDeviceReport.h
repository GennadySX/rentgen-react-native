#import <Foundation/Foundation.h>

@interface RGDeviceReport : NSObject
- (void)start;
- (void)stop;
- (NSDictionary *)read;
@end
