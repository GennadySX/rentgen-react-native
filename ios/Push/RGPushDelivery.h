#import <Foundation/Foundation.h>

typedef void (^RGPushDeliveryCompletion)(NSString *_Nullable path, NSError *_Nullable error);

void RGDeliverPush(NSDictionary *_Nonnull userInfo, RGPushDeliveryCompletion _Nonnull completion);
