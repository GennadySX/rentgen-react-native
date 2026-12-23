#import "RGSpeedTest.h"
#import <QuartzCore/QuartzCore.h>

static NSString *const RGSpeedBase = @"https://speed.cloudflare.com";
static const NSUInteger RGDownloadBytes = 25000000;
static const NSUInteger RGUploadBytes = 10000000;
static const NSTimeInterval RGSpeedLimit = 6;

@implementation RGSpeedTest {
  NSURLSession *_session;
  void (^_done)(NSNumber *, NSString *);
  BOOL _uploading;
  int64_t _total;
  NSTimeInterval _began;
  NSString *_failure;
}

- (void)measure:(NSString *)step done:(void (^)(NSNumber *, NSString *))done {
  if (_done) {
    done(nil, @"busy");
    return;
  }
  NSURLSessionConfiguration *config = [NSURLSessionConfiguration ephemeralSessionConfiguration];
  config.protocolClasses = @[];
  config.requestCachePolicy = NSURLRequestReloadIgnoringLocalCacheData;
  config.timeoutIntervalForRequest = 8;
  _session = [NSURLSession sessionWithConfiguration:config delegate:self delegateQueue:[NSOperationQueue mainQueue]];
  _done = [done copy];
  _failure = nil;
  _total = 0;
  _began = 0;
  _uploading = [step isEqualToString:@"up"];
  if ([step isEqualToString:@"ping"]) {
    [self ping:5 best:0];
    return;
  }
  NSURLSessionTask *task;
  if (_uploading) {
    NSMutableURLRequest *request = [self request:@"/__up"];
    request.HTTPMethod = @"POST";
    [request setValue:@"application/octet-stream" forHTTPHeaderField:@"Content-Type"];
    _began = [self now];
    task = [_session uploadTaskWithRequest:request fromData:[NSMutableData dataWithLength:RGUploadBytes]];
  } else {
    task = [_session dataTaskWithRequest:[self request:[NSString stringWithFormat:@"/__down?bytes=%lu", (unsigned long)RGDownloadBytes]]];
  }
  [task resume];
  dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(RGSpeedLimit * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
    [task cancel];
  });
}

- (NSMutableURLRequest *)request:(NSString *)path {
  return [NSMutableURLRequest requestWithURL:[NSURL URLWithString:[RGSpeedBase stringByAppendingString:path]]];
}

- (NSTimeInterval)now {
  return CACurrentMediaTime();
}

- (void)finish:(NSNumber *)value error:(NSString *)error {
  void (^done)(NSNumber *, NSString *) = _done;
  _done = nil;
  [_session invalidateAndCancel];
  _session = nil;
  if (done) done(value, error);
}

- (NSString *)failure:(NSURLResponse *)response {
  NSInteger status = [response isKindOfClass:[NSHTTPURLResponse class]] ? ((NSHTTPURLResponse *)response).statusCode : 200;
  return status >= 200 && status < 300 ? nil : [NSString stringWithFormat:@"HTTP %ld", (long)status];
}

- (void)ping:(NSInteger)left best:(double)best {
  if (left == 0) {
    [self finish:@(best) error:nil];
    return;
  }
  NSTimeInterval start = [self now];
  [[_session dataTaskWithRequest:[self request:@"/__down?bytes=0"] completionHandler:^(NSData *data, NSURLResponse *response, NSError *error) {
    double elapsed = ([self now] - start) * 1000;
    NSString *failure = error.localizedDescription ?: [self failure:response];
    if (failure) [self finish:nil error:failure];
    else [self ping:left - 1 best:left == 5 ? 0 : (best > 0 ? MIN(best, elapsed) : elapsed)];
  }] resume];
}

- (void)URLSession:(NSURLSession *)session dataTask:(NSURLSessionDataTask *)task didReceiveResponse:(NSURLResponse *)response completionHandler:(void (^)(NSURLSessionResponseDisposition))handler {
  _failure = [self failure:response];
  if (!_uploading) _began = [self now];
  handler(_failure ? NSURLSessionResponseCancel : NSURLSessionResponseAllow);
}

- (void)URLSession:(NSURLSession *)session dataTask:(NSURLSessionDataTask *)task didReceiveData:(NSData *)data {
  if (!_uploading) _total += data.length;
}

- (void)URLSession:(NSURLSession *)session task:(NSURLSessionTask *)task didSendBodyData:(int64_t)sent totalBytesSent:(int64_t)total totalBytesExpectedToSend:(int64_t)expected {
  _total = total;
}

- (void)URLSession:(NSURLSession *)session task:(NSURLSessionTask *)task didCompleteWithError:(NSError *)error {
  if (session != _session) return;
  NSString *failure = _failure;
  if (!failure && error && error.code != NSURLErrorCancelled) failure = error.localizedDescription;
  if (!failure && (_total == 0 || _began == 0)) failure = @"timeout";
  if (failure) [self finish:nil error:failure];
  else [self finish:@(_total * 8 / 1e6 / MAX([self now] - _began, 1e-6)) error:nil];
}

@end
