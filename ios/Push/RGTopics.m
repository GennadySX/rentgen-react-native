#import "RGTopics.h"
#import <objc/message.h>

static NSUserDefaults *RGTopicDefaults(void) {
  NSString *name = [NSBundle mainBundle].bundleIdentifier ?: [NSProcessInfo processInfo].processName;
  return [[NSUserDefaults alloc] initWithSuiteName:[name stringByAppendingString:@".rentgen-push"]];
}

NSArray<NSString *> *RGLoadTopics(void) {
  return [RGTopicDefaults() stringArrayForKey:@"topics"] ?: @[];
}

void RGSaveTopics(NSArray<NSString *> *topics) {
  [RGTopicDefaults() setObject:topics forKey:@"topics"];
}

BOOL RGFirebaseTopic(BOOL subscribe, NSString *topic, RGTopicCompletion completion) {
  Class type = NSClassFromString(@"FIRMessaging");
  if (!type) return NO;
  SEL shared = NSSelectorFromString(@"messaging");
  id messaging = [type respondsToSelector:shared] ? ((id(*)(id, SEL))objc_msgSend)(type, shared) : nil;
  if (!messaging) {
    completion(@"Firebase is not configured");
    return YES;
  }
  SEL action = NSSelectorFromString(subscribe ? @"subscribeToTopic:completion:" : @"unsubscribeFromTopic:completion:");
  if (![messaging respondsToSelector:action]) {
    completion([NSString stringWithFormat:@"FIRMessaging has no %@", NSStringFromSelector(action)]);
    return YES;
  }
  void (^done)(NSError *) = ^(NSError *error) {
    completion(error ? error.localizedDescription ?: error.description : nil);
  };
  ((void (*)(id, SEL, NSString *, id))objc_msgSend)(messaging, action, topic, done);
  return YES;
}
