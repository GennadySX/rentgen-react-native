#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

FOUNDATION_EXTERN void RGCrashInstall(NSString *path);
FOUNDATION_EXTERN NSDictionary<NSString *, id> *_Nullable RGCrashTake(NSString *path);

NS_ASSUME_NONNULL_END
