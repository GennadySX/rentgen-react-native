#import <Foundation/Foundation.h>

FOUNDATION_EXPORT NSString *RGFileKind(NSURL *url, BOOL sniff);
FOUNDATION_EXPORT NSString *RGFileMime(NSURL *url);
FOUNDATION_EXPORT NSString *RGCacheOwner(NSString *relativePath);
