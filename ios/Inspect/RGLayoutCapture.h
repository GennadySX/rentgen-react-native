#import <UIKit/UIKit.h>

typedef void (^RGLayoutCaptureDone)(NSDictionary *result);

@interface RGLayoutCapture : NSObject

- (void)captureWithOptions:(NSDictionary *)options completion:(RGLayoutCaptureDone)completion;

@end
