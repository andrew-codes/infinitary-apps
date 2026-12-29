package com.getinfinitary.kit;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Carries the emulator's own loopback ports to the computer's over the emulator's network, so the app and its journey
 * reach the test home at 127.0.0.1 as they did through `adb reverse`, and keep reaching it while the adb link is down
 * (docs/testing.md, "The Android check on request"). The emulator names the computer's loopback 10.0.2.2.
 *
 * scripts/android-journeys.ts starts it on the emulator as the shell user, from the instrumented test APK, with
 * {@code app_process}: a process of the shell user's is outside Doze's network block, as adbd's reverse was, so the
 * Phase 2 gate's idle phone still reaches the home through it, and outside the app's process, which a journey ends.
 * It is plain Java with nothing beyond the platform, since the test APK leaves out the libraries the app holds, such as
 * Kotlin's.
 *
 * <pre>CLASSPATH=bridge.apk app_process / com.getinfinitary.kit.EmulatorLoopbackBridge \
 *   &lt;upstream host&gt; &lt;ready file&gt; &lt;port,...&gt; [&lt;control&gt; &lt;path&gt;...]</pre>
 *
 * Each port listens at 127.0.0.1 and each connection dials the same port on the upstream host. Once every port
 * listens, the ready file is written. Each control path, {@code standby-state} or {@code reach-listens}, is read every
 * half second for the ports its {@code listens} names, which the home opens mid-journey; each new one is carried too,
 * and for {@code reach-listens} the home is told with {@code reach-forwarded-<port>}, since that journey dials at once.
 */
public final class EmulatorLoopbackBridge {
    private static final Pattern LISTENS = Pattern.compile("\"listens\"\\s*:\\s*\\[([^\\]]*)\\]");
    private static final Pattern PORT = Pattern.compile(":(\\d+)\"");
    private static final int DIAL_MS = 10_000;
    private static final long POLL_MS = 500;

    private final String upstreamHost;
    /**
     * The phone dials 127.0.0.1 itself. Android's {@code InetAddress.getLoopbackAddress()} answers ::1, where nothing
     * the journeys dial would arrive.
     */
    private final InetAddress loopback;
    private final Set<Integer> carried = new HashSet<>();
    private final List<ServerSocket> listeners = new ArrayList<>();
    private volatile boolean closed;

    public EmulatorLoopbackBridge(String upstreamHost) {
        this.upstreamHost = upstreamHost;
        try {
            this.loopback = InetAddress.getByAddress("localhost", new byte[] {127, 0, 0, 1});
        } catch (java.net.UnknownHostException never) {
            throw new IllegalStateException(never);
        }
    }

    /**
     * Listens at loopback's {@code listenPort} (0 for any) and carries each connection to {@code upstreamPort} on the
     * upstream host; answers the port it listens at. On the emulator both ports are the same number.
     */
    public synchronized int carry(int upstreamPort, int listenPort) throws IOException {
        ServerSocket server = new ServerSocket();
        server.setReuseAddress(true);
        server.bind(new InetSocketAddress(loopback, listenPort));
        listeners.add(server);
        carried.add(upstreamPort);
        start("bridge-listen-" + upstreamPort, () -> accept(server, upstreamPort));
        return server.getLocalPort();
    }

    private synchronized boolean carries(int upstreamPort) {
        return carried.contains(upstreamPort);
    }

    private void accept(ServerSocket server, int upstreamPort) {
        while (!closed) {
            Socket phone;
            try {
                phone = server.accept();
            } catch (IOException ended) {
                return;
            }
            start("bridge-dial-" + upstreamPort, () -> join(phone, upstreamPort));
        }
    }

    /**
     * Joins one phone connection to the upstream port. A dial the computer refuses closes the phone's side, as adbd's
     * reverse did. Each side's end of stream ends the other side's sending only, so a request whose sender finished
     * still gets its answer; a broken side closes both. A refused dial and the side that broke first each print a line,
     * which the runner keeps as {@code bridge.log}: the journey sees only an answer that never came.
     */
    private void join(Socket phone, int upstreamPort) {
        Socket computer = new Socket();
        try {
            phone.setTcpNoDelay(true);
            computer.setTcpNoDelay(true);
            computer.connect(new InetSocketAddress(upstreamHost, upstreamPort), DIAL_MS);
        } catch (IOException refused) {
            say("The dial to " + upstreamPort + " failed: " + refused);
            closeQuietly(phone);
            closeQuietly(computer);
            return;
        }
        Thread up = start("bridge-up-" + upstreamPort, () -> pump(phone, computer, "phone to " + upstreamPort));
        pump(computer, phone, upstreamPort + " to phone");
        try {
            up.join();
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
        }
        closeQuietly(phone);
        closeQuietly(computer);
    }

    private static void pump(Socket from, Socket to, String way) {
        byte[] buffer = new byte[64 * 1024];
        long carried = 0;
        try {
            InputStream in = from.getInputStream();
            OutputStream out = to.getOutputStream();
            int read;
            while ((read = in.read(buffer)) >= 0) {
                out.write(buffer, 0, read);
                out.flush();
                carried += read;
            }
            to.shutdownOutput();
        } catch (IOException broken) {
            // The other way's break closed both sockets, and it said so.
            if (!from.isClosed() && !to.isClosed()) say("The connection " + way + " broke after " + carried + " bytes: " + broken);
            closeQuietly(from);
            closeQuietly(to);
        }
    }

    /**
     * Reads {@code path} on the home's control every half second until closed and carries each port its
     * {@code listens} names that is not carried yet.
     */
    public void follow(String control, String path) {
        start("bridge-follow-" + path, () -> {
            while (!closed) {
                try {
                    for (int port : listedPorts(request(control, "GET", path))) {
                        if (carries(port)) continue;
                        carry(port, port);
                        if (path.equals("reach-listens")) request(control, "POST", "reach-forwarded-" + port);
                    }
                } catch (IOException notYet) {
                    // The home answers once its journey starts what it lists; the next reading asks again.
                }
                try {
                    Thread.sleep(POLL_MS);
                } catch (InterruptedException interrupted) {
                    return;
                }
            }
        });
    }

    /** The ports a control's answer lists in {@code listens}, each written as an address ending in its port. */
    public static List<Integer> listedPorts(String answer) {
        List<Integer> ports = new ArrayList<>();
        Matcher listens = LISTENS.matcher(answer);
        if (!listens.find()) return ports;
        Matcher port = PORT.matcher(listens.group(1));
        while (port.find()) ports.add(Integer.parseInt(port.group(1)));
        return ports;
    }

    /** One HTTP/1.0 request to the home's control, dialled on the upstream host, answering the body. */
    private String request(String control, String method, String path) throws IOException {
        URI uri = URI.create(control.replaceAll("/+$", "") + "/" + path);
        try (Socket socket = new Socket()) {
            socket.connect(new InetSocketAddress(upstreamHost, uri.getPort()), DIAL_MS);
            socket.setSoTimeout(DIAL_MS);
            String body = method.equals("GET") ? "" : "{}";
            String head = method + " " + uri.getRawPath() + " HTTP/1.0\r\nHost: 127.0.0.1:" + uri.getPort()
                + "\r\nContent-Type: application/json\r\nContent-Length: " + body.length() + "\r\n\r\n";
            OutputStream out = socket.getOutputStream();
            out.write((head + body).getBytes(StandardCharsets.UTF_8));
            out.flush();
            ByteArrayOutputStream answer = new ByteArrayOutputStream();
            InputStream in = socket.getInputStream();
            byte[] buffer = new byte[8 * 1024];
            for (int read; (read = in.read(buffer)) >= 0; ) answer.write(buffer, 0, read);
            String text = answer.toString(StandardCharsets.UTF_8);
            String status = text.split("\r\n", 2)[0];
            if (!status.matches("HTTP/1\\.[01] 200\\b.*")) throw new IOException(path + " answered " + status);
            int split = text.indexOf("\r\n\r\n");
            return split < 0 ? "" : text.substring(split + 4);
        }
    }

    public synchronized void close() {
        closed = true;
        for (ServerSocket server : listeners) closeQuietly(server);
    }

    private static void say(String line) {
        System.out.println(System.currentTimeMillis() + " " + line);
    }

    private static Thread start(String name, Runnable work) {
        Thread thread = new Thread(work, name);
        thread.setDaemon(true);
        thread.start();
        return thread;
    }

    private static void closeQuietly(java.io.Closeable closeable) {
        try {
            closeable.close();
        } catch (IOException ignored) {
        }
    }

    public static void main(String[] args) throws Exception {
        if (args.length < 3 || args.length % 2 == 0)
            throw new IllegalArgumentException("usage: <upstream host> <ready file> <port,...> [<control> <path>...]");
        EmulatorLoopbackBridge bridge = new EmulatorLoopbackBridge(args[0]);
        for (String port : args[2].split(",")) if (!port.isEmpty()) bridge.carry(Integer.parseInt(port), Integer.parseInt(port));
        for (int at = 3; at < args.length; at += 2) bridge.follow(args[at], args[at + 1]);
        File ready = new File(args[1]);
        if (!ready.createNewFile() && !ready.exists()) throw new IOException("Could not write " + ready);
        System.out.println("The bridge carries " + args[2] + " to " + args[0]);
        Thread.currentThread().join();
    }
}
