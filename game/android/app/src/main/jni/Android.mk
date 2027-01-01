# Node.js as nodejs-mobile builds it (ROVER_NODE, where build.ps1 put it), and the
# few lines that start it.
HERE := $(call my-dir)

LOCAL_PATH := $(ROVER_NODE)/bin
include $(CLEAR_VARS)
LOCAL_MODULE := node
LOCAL_SRC_FILES := $(TARGET_ARCH_ABI)/libnode.so
include $(PREBUILT_SHARED_LIBRARY)

LOCAL_PATH := $(HERE)
include $(CLEAR_VARS)
LOCAL_MODULE := rover-node
LOCAL_SRC_FILES := rover-node.cpp
LOCAL_SHARED_LIBRARIES := node
LOCAL_LDLIBS := -llog
# Also for phones whose memory pages are 16 KB.
LOCAL_LDFLAGS := -Wl,-z,max-page-size=16384
include $(BUILD_SHARED_LIBRARY)
