package net.quarc.rover;

/** Node.js inside the app (nodejs-mobile), so that the program of the computer runs here too. */
final class Node {
    static {
        System.loadLibrary("node");
        System.loadLibrary("rover-node");
    }

    /** Runs until the program ends. Once in the life of a process. */
    static native int start(String[] args);
}
