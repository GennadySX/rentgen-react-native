#import <Foundation/Foundation.h>

typedef void (^RGTopicCompletion)(NSString *_Nullable error);

NSArray<NSString *> *_Nonnull RGLoadTopics(void);
void RGSaveTopics(NSArray<NSString *> *_Nonnull topics);
BOOL RGFirebaseTopic(BOOL subscribe, NSString *_Nonnull topic, RGTopicCompletion _Nonnull completion);
