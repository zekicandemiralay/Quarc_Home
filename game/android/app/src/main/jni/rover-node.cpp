// Starts Node.js in a thread of the app. What the program prints goes to the
// phone's log, under "rover".
#include <android/log.h>
#include <jni.h>
#include <pthread.h>
#include <stdio.h>
#include <string.h>
#include <unistd.h>

#include <string>
#include <vector>

namespace node {
int Start(int argc, char* argv[]);  // all that is needed of node.h
}

static int said[2];

static void* forward(void*) {
    char buffer[2048];
    ssize_t n;
    while ((n = read(said[0], buffer, sizeof buffer - 1)) > 0) {
        if (buffer[n - 1] == '\n') n--;
        buffer[n] = 0;
        __android_log_write(ANDROID_LOG_INFO, "rover", buffer);
    }
    return nullptr;
}

extern "C" JNIEXPORT jint JNICALL Java_net_quarc_rover_Node_start(JNIEnv* env, jclass, jobjectArray args) {
    static std::string all;  // Node wants the arguments one after another in one piece
    std::vector<size_t> starts;
    for (jsize i = 0; i < env->GetArrayLength(args); i++) {
        auto one = static_cast<jstring>(env->GetObjectArrayElement(args, i));
        const char* text = env->GetStringUTFChars(one, nullptr);
        starts.push_back(all.size());
        all.append(text, strlen(text) + 1);
        env->ReleaseStringUTFChars(one, text);
        env->DeleteLocalRef(one);
    }
    std::vector<char*> argv;
    for (size_t at : starts) argv.push_back(&all[at]);
    argv.push_back(nullptr);

    if (pipe(said) == 0) {
        setvbuf(stdout, nullptr, _IOLBF, 0);
        setvbuf(stderr, nullptr, _IONBF, 0);
        dup2(said[1], STDOUT_FILENO);
        dup2(said[1], STDERR_FILENO);
        pthread_t thread;
        if (pthread_create(&thread, nullptr, forward, nullptr) == 0) pthread_detach(thread);
    }
    return node::Start(static_cast<int>(starts.size()), argv.data());
}
