#import <Foundation/Foundation.h>

typedef struct {
  NSUInteger views;
  NSUInteger layers;
} RGViewCount;

FOUNDATION_EXPORT RGViewCount RGCountVisibleViews(void);
