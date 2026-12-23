#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

@interface RGStores : NSObject

- (NSArray<NSDictionary *> *)listWithSuites:(NSArray<NSString *> *)suites;
- (nullable NSDictionary<NSString *, NSString *> *)read:(NSString *)storeId error:(NSError **)error;
- (BOOL)set:(NSString *)storeId key:(NSString *)key value:(NSString *)value error:(NSError **)error;
- (BOOL)remove:(NSString *)storeId key:(NSString *)key error:(NSError **)error;

@end

@interface RGSQLiteFiles : NSObject

- (NSArray<NSDictionary *> *)list;
- (nullable NSDictionary *)query:(NSString *)path sql:(NSString *)sql limit:(NSUInteger)limit error:(NSError **)error;

@end

NS_ASSUME_NONNULL_END
