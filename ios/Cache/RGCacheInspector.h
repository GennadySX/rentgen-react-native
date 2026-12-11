#import <Foundation/Foundation.h>

@interface RGCacheInspector : NSObject

- (NSDictionary *)listWithLimit:(NSUInteger)limit;
- (NSDictionary *)readRoot:(NSString *)rootID path:(NSString *)path maxBytes:(NSUInteger)maxBytes error:(NSError **)error;
- (BOOL)deleteRoot:(NSString *)rootID path:(NSString *)path;

@end
