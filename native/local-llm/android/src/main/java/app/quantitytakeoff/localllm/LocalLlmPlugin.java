package app.quantitytakeoff.localllm;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.common.util.concurrent.FutureCallback;
import com.google.common.util.concurrent.Futures;
import com.google.common.util.concurrent.ListenableFuture;
import com.google.common.util.concurrent.MoreExecutors;
import com.google.mediapipe.tasks.genai.llminference.LlmInference;
import com.google.mediapipe.tasks.genai.llminference.LlmInferenceSession;
import com.google.mediapipe.tasks.genai.llminference.PromptTemplates;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * The private assistant's model inside the Android app: an open model file downloaded once into the app's own storage
 * (resumable), then run on the phone by Google's on-device runtime (GPU, or CPU when the GPU is not supported).
 * Nothing the person asks is sent anywhere; the only network use is the one-time model download.
 */
@CapacitorPlugin(name = "LocalLlm")
public class LocalLlmPlugin extends Plugin {
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private volatile LlmInference llm;
    private volatile LlmInferenceSession session;
    private volatile String backend = "";
    private volatile boolean stopDownload;
    private volatile boolean generating;

    private File dir() {
        File d = new File(getContext().getFilesDir(), "models");
        if (!d.exists()) d.mkdirs();
        return d;
    }

    private File modelFile(String name) { return new File(dir(), name); }

    private File partFile(String name) { return new File(dir(), name + ".part"); }

    private static String safeName(PluginCall call) {
        String n = call.getString("file", "model.task");
        return n.replaceAll("[^A-Za-z0-9._-]", "_");
    }

    /** Whether the model file is on the phone (complete), how much of an interrupted download is kept, and if it is loaded. */
    @PluginMethod
    public void status(PluginCall call) {
        String name = safeName(call);
        long expected = call.getLong("bytes", 0L);
        File f = modelFile(name), p = partFile(name);
        JSObject r = new JSObject();
        r.put("downloaded", f.exists() && (expected <= 0 || f.length() == expected));
        r.put("bytes", f.exists() ? f.length() : 0);
        r.put("partBytes", p.exists() ? p.length() : 0);
        r.put("loaded", llm != null);
        r.put("backend", backend);
        r.put("freeBytes", dir().getUsableSpace());
        call.resolve(r);
    }

    /**
     * Downloads the model, continuing an interrupted download from where it stopped (HTTP Range).
     * Sends "progress" events {loaded, total}; resolves when the file is complete.
     */
    @PluginMethod
    public void download(PluginCall call) {
        String url = call.getString("url");
        String name = safeName(call);
        long expected = call.getLong("bytes", 0L);
        if (url == null || !url.startsWith("https://")) { call.reject("an https url is required"); return; }
        stopDownload = false;
        worker.execute(() -> {
            File part = partFile(name), done = modelFile(name);
            try {
                if (done.exists() && (expected <= 0 || done.length() == expected)) { call.resolve(); return; }
                if (expected > 0 && dir().getUsableSpace() < expected - part.length() + 200L * 1024 * 1024) {
                    call.reject("not enough storage", "NO_SPACE");
                    return;
                }
                int attempts = 0;
                while (true) {
                    long have = part.exists() ? part.length() : 0;
                    try {
                        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
                        c.setInstanceFollowRedirects(true);
                        c.setConnectTimeout(30000);
                        c.setReadTimeout(60000);
                        if (have > 0) c.setRequestProperty("Range", "bytes=" + have + "-");
                        int code = c.getResponseCode();
                        if (code == 416) break; // already complete
                        if (code != 200 && code != 206) throw new RuntimeException("HTTP " + code);
                        boolean append = code == 206 && have > 0;
                        long total = append ? have + c.getContentLengthLong() : c.getContentLengthLong();
                        if (!append) have = 0;
                        try (InputStream in = c.getInputStream(); FileOutputStream out = new FileOutputStream(part, append)) {
                            byte[] buf = new byte[1 << 16];
                            long lastSent = 0;
                            int n;
                            while ((n = in.read(buf)) > 0) {
                                if (stopDownload) throw new InterruptedException("stopped");
                                out.write(buf, 0, n);
                                have += n;
                                if (have - lastSent > 4L * 1024 * 1024) {
                                    lastSent = have;
                                    JSObject p = new JSObject();
                                    p.put("loaded", have);
                                    p.put("total", total > 0 ? total : expected);
                                    notifyListeners("progress", p);
                                }
                            }
                        }
                        break;
                    } catch (InterruptedException e) {
                        call.reject("download stopped", "STOPPED");
                        return;
                    } catch (Exception e) {
                        // A dropped connection: try again from what is saved (the progress made is kept).
                        if (++attempts > 20) throw e;
                        Thread.sleep(Math.min(30000, 2000L * attempts));
                    }
                }
                if (expected > 0 && part.length() != expected) {
                    long got = part.length();
                    if (got > expected) part.delete();
                    call.reject("incomplete download (" + got + " of " + expected + " bytes)", "INCOMPLETE");
                    return;
                }
                if (done.exists()) done.delete();
                if (!part.renameTo(done)) { call.reject("could not save the model file"); return; }
                call.resolve();
            } catch (Exception e) {
                call.reject("download failed: " + e.getMessage(), "DOWNLOAD");
            }
        });
    }

    @PluginMethod
    public void stopDownload(PluginCall call) {
        stopDownload = true;
        call.resolve();
    }

    /** Loads the model into memory: GPU first, CPU when the GPU runtime is not available on this phone. */
    @PluginMethod
    public void load(PluginCall call) {
        String name = safeName(call);
        int maxTokens = call.getInt("maxTokens", 4096);
        worker.execute(() -> {
            File f = modelFile(name);
            if (!f.exists()) { call.reject("model not downloaded", "ABSENT"); return; }
            if (llm != null) {
                JSObject r = new JSObject();
                r.put("backend", backend);
                call.resolve(r);
                return;
            }
            // Throwable, not Exception: a phone whose CPU type has no engine library fails with UnsatisfiedLinkError (an
            // Error), which must become a message in the app, not a crash.
            Throwable last = null;
            for (LlmInference.Backend b : new LlmInference.Backend[] { LlmInference.Backend.GPU, LlmInference.Backend.CPU }) {
                try {
                    LlmInference.LlmInferenceOptions o = LlmInference.LlmInferenceOptions.builder()
                        .setModelPath(f.getAbsolutePath())
                        .setMaxTokens(maxTokens)
                        .setPreferredBackend(b)
                        .build();
                    llm = LlmInference.createFromOptions(getContext(), o);
                    backend = b == LlmInference.Backend.GPU ? "gpu" : "cpu";
                    JSObject r = new JSObject();
                    r.put("backend", backend);
                    call.resolve(r);
                    return;
                } catch (Throwable e) {
                    last = e;
                }
            }
            call.reject("could not load the model: " + (last != null ? last.getMessage() : "unknown"), "LOAD");
        });
    }

    /**
     * Answers one prompt (already in the model's chat format). Sends "token" events {text} with the answer so far and
     * resolves {text} at the end. Each question gets a fresh session: the app sends the context it needs every time.
     */
    @PluginMethod
    public void generate(PluginCall call) {
        String prompt = call.getString("prompt");
        if (prompt == null) { call.reject("prompt is required"); return; }
        if (llm == null) { call.reject("model not loaded", "NOT_LOADED"); return; }
        if (generating) { call.reject("already answering", "BUSY"); return; }
        float temperature = call.getFloat("temperature", 0.2f);
        generating = true;
        worker.execute(() -> {
            try {
                if (session != null) { try { session.close(); } catch (Exception ignored) { } }
                // The prompt carries its own chat markers, so the runtime adds none.
                PromptTemplates none = PromptTemplates.builder()
                    .setUserPrefix("").setUserSuffix("").setModelPrefix("").setModelSuffix("")
                    .setSystemPrefix("").setSystemSuffix("").build();
                LlmInferenceSession.LlmInferenceSessionOptions so = LlmInferenceSession.LlmInferenceSessionOptions.builder()
                    .setTemperature(temperature).setTopK(40).setTopP(0.9f).setPromptTemplates(none).build();
                session = LlmInferenceSession.createFromOptions(llm, so);
                session.addQueryChunk(prompt);
                final StringBuilder sb = new StringBuilder();
                ListenableFuture<String> f = session.generateResponseAsync((partial, done) -> {
                    if (partial != null) sb.append(partial);
                    JSObject t = new JSObject();
                    t.put("text", sb.toString());
                    t.put("done", done);
                    notifyListeners("token", t);
                });
                Futures.addCallback(f, new FutureCallback<String>() {
                    @Override public void onSuccess(String result) {
                        generating = false;
                        JSObject r = new JSObject();
                        r.put("text", sb.length() > 0 ? sb.toString() : (result != null ? result : ""));
                        call.resolve(r);
                    }
                    @Override public void onFailure(Throwable t) {
                        generating = false;
                        JSObject r = new JSObject();
                        r.put("text", sb.toString());
                        r.put("stopped", true);
                        call.resolve(r); // a stopped answer keeps what was written
                    }
                }, MoreExecutors.directExecutor());
            } catch (Throwable e) {
                generating = false;
                call.reject("answer failed: " + e.getMessage(), "GENERATE");
            }
        });
    }

    @PluginMethod
    public void stop(PluginCall call) {
        LlmInferenceSession s = session;
        if (s != null) { try { s.cancelGenerateResponseAsync(); } catch (Exception ignored) { } }
        call.resolve();
    }

    /** Frees memory and deletes the model file (and any partial download) from the phone. */
    @PluginMethod
    public void remove(PluginCall call) {
        String name = safeName(call);
        worker.execute(() -> {
            try { if (session != null) session.close(); } catch (Exception ignored) { }
            try { if (llm != null) llm.close(); } catch (Exception ignored) { }
            session = null;
            llm = null;
            backend = "";
            modelFile(name).delete();
            partFile(name).delete();
            call.resolve();
        });
    }
}
