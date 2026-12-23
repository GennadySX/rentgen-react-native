#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

FOUNDATION_EXTERN void RGLocationInstall(void);
FOUNDATION_EXTERN NSString *_Nullable RGLocationSet(double latitude, double longitude, double altitude, double accuracy, double speed, double course);
FOUNDATION_EXTERN void RGLocationClear(void);

NS_ASSUME_NONNULL_END
