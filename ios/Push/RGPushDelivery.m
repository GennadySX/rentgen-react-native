#import "RGPushDelivery.h"
#import <UIKit/UIKit.h>
#import <UserNotifications/UserNotifications.h>

static NSString *RGString(id value) {
  if ([value isKindOfClass:[NSString class]]) return value;
  if ([value isKindOfClass:[NSNumber class]]) return [value stringValue];
  return nil;
}

static UNMutableNotificationContent *RGContent(NSDictionary *userInfo) {
  NSDictionary *aps = [userInfo[@"aps"] isKindOfClass:[NSDictionary class]] ? userInfo[@"aps"] : @{};
  id alert = aps[@"alert"];
  UNMutableNotificationContent *content = [UNMutableNotificationContent new];
  if ([alert isKindOfClass:[NSDictionary class]]) {
    content.title = RGString(alert[@"title"]) ?: @"";
    content.subtitle = RGString(alert[@"subtitle"]) ?: @"";
    content.body = RGString(alert[@"body"]) ?: @"";
  } else if ([alert isKindOfClass:[NSString class]]) {
    content.body = alert;
  } else {
    return nil;
  }
  if (!content.title.length && !content.subtitle.length && !content.body.length) return nil;
  if ([aps[@"badge"] isKindOfClass:[NSNumber class]]) content.badge = aps[@"badge"];
  id sound = aps[@"sound"];
  if ([sound isKindOfClass:[NSString class]] && [sound length]) {
    content.sound = [sound isEqualToString:@"default"] ? [UNNotificationSound defaultSound] : [UNNotificationSound soundNamed:sound];
  } else if (sound) {
    content.sound = [UNNotificationSound defaultSound];
  }
  content.userInfo = userInfo;
  return content;
}

static NSString *RGCallDelegate(NSDictionary *userInfo) {
  UIApplication *app = [UIApplication sharedApplication];
  id<UIApplicationDelegate> delegate = app.delegate;
  SEL selector = @selector(application:didReceiveRemoteNotification:fetchCompletionHandler:);
  if (!delegate || ![delegate respondsToSelector:selector]) return nil;
  [delegate application:app didReceiveRemoteNotification:userInfo fetchCompletionHandler:^(UIBackgroundFetchResult result) {
  }];
  return @"application(_:didReceiveRemoteNotification:fetchCompletionHandler:)";
}

static void RGFinish(NSDictionary *userInfo, NSString *notification, NSString *problem, RGPushDeliveryCompletion completion) {
  dispatch_async(dispatch_get_main_queue(), ^{
    NSString *delegatePath = RGCallDelegate(userInfo);
    NSMutableArray<NSString *> *parts = [NSMutableArray new];
    if (notification) [parts addObject:notification];
    if (delegatePath) [parts addObject:delegatePath];
    if (!parts.count) {
      NSString *reason = problem ?: @"Payload has no alert and the app delegate does not implement application(_:didReceiveRemoteNotification:fetchCompletionHandler:)";
      completion(nil, [NSError errorWithDomain:@"rentgen" code:1 userInfo:@{NSLocalizedDescriptionKey : reason}]);
      return;
    }
    NSString *path = [parts componentsJoinedByString:@" + "];
    if (problem) path = [path stringByAppendingFormat:@" (%@)", problem];
    completion(path, nil);
  });
}

void RGDeliverPush(NSDictionary *userInfo, RGPushDeliveryCompletion completion) {
  UNMutableNotificationContent *content = RGContent(userInfo);
  if (!content) {
    RGFinish(userInfo, nil, nil, completion);
    return;
  }
  UNUserNotificationCenter *center = [UNUserNotificationCenter currentNotificationCenter];
  [center getNotificationSettingsWithCompletionHandler:^(UNNotificationSettings *settings) {
    UNAuthorizationStatus status = settings.authorizationStatus;
    if (status == UNAuthorizationStatusDenied || status == UNAuthorizationStatusNotDetermined) {
      RGFinish(userInfo, nil, @"notification not shown: the app has no notification permission", completion);
      return;
    }
    NSString *identifier = [@"rentgen-" stringByAppendingString:[NSUUID UUID].UUIDString];
    UNNotificationRequest *request = [UNNotificationRequest requestWithIdentifier:identifier content:content trigger:nil];
    [center addNotificationRequest:request withCompletionHandler:^(NSError *error) {
      if (error) RGFinish(userInfo, nil, [@"notification failed: " stringByAppendingString:error.localizedDescription], completion);
      else RGFinish(userInfo, @"local notification", nil, completion);
    }];
  }];
}
