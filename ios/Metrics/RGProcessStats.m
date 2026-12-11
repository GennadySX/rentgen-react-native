#import "RGProcessStats.h"
#import <mach/mach.h>

double RGProcessCPU(NSUInteger *threadCount) {
  thread_array_t threads;
  mach_msg_type_number_t count = 0;
  if (task_threads(mach_task_self(), &threads, &count) != KERN_SUCCESS) return -1;
  double total = 0;
  for (mach_msg_type_number_t i = 0; i < count; i++) {
    thread_basic_info_data_t info;
    mach_msg_type_number_t infoCount = THREAD_BASIC_INFO_COUNT;
    if (thread_info(threads[i], THREAD_BASIC_INFO, (thread_info_t)&info, &infoCount) == KERN_SUCCESS
        && !(info.flags & TH_FLAGS_IDLE)) {
      total += info.cpu_usage / (double)TH_USAGE_SCALE * 100.0;
    }
    mach_port_deallocate(mach_task_self(), threads[i]);
  }
  vm_deallocate(mach_task_self(), (vm_address_t)threads, count * sizeof(thread_t));
  if (threadCount) *threadCount = count;
  return total;
}

uint64_t RGProcessFootprint(void) {
  task_vm_info_data_t info;
  mach_msg_type_number_t count = TASK_VM_INFO_COUNT;
  if (task_info(mach_task_self(), TASK_VM_INFO, (task_info_t)&info, &count) != KERN_SUCCESS) return 0;
  return info.phys_footprint;
}
