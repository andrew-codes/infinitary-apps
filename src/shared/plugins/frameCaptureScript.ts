import { CAPTURE_CONSTRAINT_NAMES } from "./capture";

/**
 * Trusted bridge code for a card's camera and microphone
 * (docs/live-prototype-security.md, "Camera and microphone"), spliced into
 * `FRAME_BRIDGE_SCRIPT`. It answers the web's own calls, so a card's code is
 * the code a website runs: `getUserMedia`, `enumerateDevices` and the
 * camera's and microphone's `permissions.query`. The frame itself never holds
 * a device: the window asks the person, opens it, and sends each picture and
 * sound over a port only this document is handed, which this rebuilds into
 * real tracks.
 *
 * The calls are replaced on the prototypes, since an engine can hand out a
 * new object for `navigator.mediaDevices` that would not carry an override.
 * Where the host offers no capture (`caps.capture`) `getUserMedia` answers
 * NotAllowedError here, and the other two run the browser's own, which
 * FRAME_ALLOW and the main process refuse.
 *
 * A track is a MediaStreamTrackGenerator given the plain track's prototype,
 * so the card reads it as the track a website gets, with no way to write to
 * it. What the browser cannot know of such a track - its label, its settings,
 * its mute - is answered from what the window sent.
 */
export const FRAME_CAPTURE_SCRIPT = `  var capture = { tracks: new WeakMap(), asked: [], permissions: { camera: "prompt", microphone: "prompt" } };
  var CONSTRAINT_NAMES = ${JSON.stringify(CAPTURE_CONSTRAINT_NAMES)};
  function plainConstraint(value) {
    if (value === null || typeof value !== "object") return value;
    if (Array.isArray(value)) return value.map(String);
    var plain = {};
    ["exact", "ideal", "min", "max"].forEach(function (name) {
      if (value[name] !== undefined) plain[name] = Array.isArray(value[name]) ? value[name].map(String) : value[name];
    });
    return plain;
  }
  function plainConstraints(value) {
    var plain = {};
    if (value === null || typeof value !== "object") return plain;
    CONSTRAINT_NAMES.forEach(function (name) {
      if (value[name] !== undefined && value[name] !== null) plain[name] = plainConstraint(value[name]);
    });
    if (Array.isArray(value.advanced)) {
      plain.advanced = value.advanced.map(function (set) {
        var one = plainConstraints(set);
        delete one.advanced;
        return one;
      });
    }
    return plain;
  }
  function copied(value) {
    return JSON.parse(JSON.stringify(value));
  }
  function captureRefused(answer) {
    if (answer.name === "OverconstrainedError" && typeof OverconstrainedError === "function")
      return new OverconstrainedError(answer.constraint || "", answer.message);
    return new DOMException(answer.message, answer.name);
  }
  // An ask the host cannot read is the card's own mistake; any other refusal of the bridge's, such as too many asks at once, reads as the standard's.
  function askCapture(payload) {
    return request("capture", { ask: payload }).then(function (answer) {
      if (answer.ok) return answer;
      throw captureRefused(answer);
    }, function (error) {
      throw error.code === "bad_request" ? new TypeError(error.message) : new DOMException(error.message, "NotAllowedError");
    });
  }
  function sayTrack(source, type) {
    source.copies.slice().forEach(function (track) { track.dispatchEvent(new Event(type)); });
  }
  // Silence stands in for a microphone something else has, so a recorder and an audio graph keep their time.
  function writeSilence(source) {
    var now = performance.now();
    var frames = Math.floor((now - source.silentSince) * source.rate / 1000);
    if (frames <= 0) return;
    source.silentSince += frames * 1000 / source.rate;
    writeSound(source, new Float32Array(frames), 1, source.rate, source.next);
  }
  function writeSound(source, samples, channels, rate, at) {
    var frames = samples.length / channels;
    var from = Math.max(at, source.next);
    source.next = from + Math.round(frames * 1000000 / rate);
    source.rate = rate;
    return source.writer.write(new AudioData({
      format: "f32-planar", sampleRate: rate, numberOfFrames: frames, numberOfChannels: channels, timestamp: from, data: samples
    }));
  }
  function setMuted(source, muted) {
    if (source.muted === muted) return;
    source.muted = muted;
    clearInterval(source.silence);
    if (muted && source.kind === "microphone") {
      source.silentSince = performance.now();
      source.silence = setInterval(function () { writeSilence(source); }, 50);
    }
  }
  function endSource(source) {
    clearInterval(source.silence);
    delete source.stream.sources[source.id];
    if (!Object.keys(source.stream.sources).length) source.stream.port.close();
  }
  function heardCapture(stream, data) {
    var source = stream.sources[data.track];
    if (!source) {
      if (data.picture) data.picture.close();
      return;
    }
    var taken = function () { stream.port.postMessage({ type: "taken", track: source.id }); };
    if (data.type === "picture") {
      // Chromium drops a picture stamped no later than the one before it, as after a change of camera.
      source.next = Math.max(data.at, source.next + 1);
      var frame = new VideoFrame(data.picture, { timestamp: source.next });
      data.picture.close();
      source.writer.write(frame).then(taken, taken);
    } else if (data.type === "sound") {
      writeSound(source, data.samples, data.channels, data.rate, data.at).then(taken, taken);
    } else if (data.type === "mute") {
      setMuted(source, true);
      sayTrack(source, "mute");
    } else if (data.type === "unmute" || data.type === "facts") {
      source.facts = { label: data.label, settings: data.settings, capabilities: data.capabilities };
      if (data.type === "unmute" && source.muted) {
        setMuted(source, false);
        sayTrack(source, "unmute");
      }
    } else if (data.type === "end") {
      endSource(source);
      // Closing the writer ends the track and fires its own ended event.
      source.writer.close().catch(function () {});
    }
  }
  function openedStream(answer, asked) {
    var stream = { port: answer.port, sources: {} };
    var tracks = answer.tracks.map(function (track) {
      var generator = new MediaStreamTrackGenerator({ kind: track.kind === "camera" ? "video" : "audio" });
      var source = {
        id: track.id, kind: track.kind, stream: stream, writer: generator.writable.getWriter(),
        facts: { label: track.label, settings: track.settings, capabilities: track.capabilities },
        constraints: asked[track.kind], copies: [generator], muted: false, silence: 0, silentSince: 0, next: 0, rate: 48000
      };
      Object.setPrototypeOf(generator, MediaStreamTrack.prototype);
      capture.tracks.set(generator, source);
      stream.sources[track.id] = source;
      setMuted(source, track.muted);
      return generator;
    });
    answer.port.onmessage = function (event) { heardCapture(stream, event.data); };
    return new MediaStream(tracks);
  }
  function setPermissions(next) {
    var before = capture.permissions;
    capture.permissions = next;
    capture.asked.slice().forEach(function (entry) {
      if (before[entry.name] !== next[entry.name]) entry.status.dispatchEvent(new Event("change"));
    });
  }
  function devicesChanged() {
    if (caps.capture && navigator.mediaDevices) navigator.mediaDevices.dispatchEvent(new Event("devicechange"));
  }
  (function () {
    if (typeof MediaDevices !== "function" || typeof MediaStreamTrackGenerator !== "function") return;
    var call = Reflect.apply;
    function method(owner, name, make) {
      var own = Object.getOwnPropertyDescriptor(owner, name);
      if (!own || typeof own.value !== "function") return;
      var made = make(own.value);
      Object.defineProperty(made, "name", { value: name, configurable: true });
      Object.defineProperty(owner, name, { value: made, writable: true, enumerable: own.enumerable, configurable: true });
    }
    function getter(owner, name, read) {
      var own = Object.getOwnPropertyDescriptor(owner, name);
      if (!own || !own.get) return;
      Object.defineProperty(owner, name, {
        get: function () {
          var source = capture.tracks.get(this);
          return source ? read(source) : call(own.get, this, []);
        },
        set: own.set, enumerable: own.enumerable, configurable: true
      });
    }
    function trackMethod(name, answer) {
      method(MediaStreamTrack.prototype, name, function (own) {
        return function () {
          var source = capture.tracks.get(this);
          return source ? answer(source, this, arguments, own) : call(own, this, arguments);
        };
      });
    }
    method(MediaDevices.prototype, "getUserMedia", function () {
      return function getUserMedia(constraints) {
        var payload = { op: "open" };
        var asked = {};
        try {
          if (constraints && constraints.video) asked.camera = plainConstraints(constraints.video);
          if (constraints && constraints.audio) asked.microphone = plainConstraints(constraints.audio);
          if (!asked.camera && !asked.microphone)
            throw new TypeError("Failed to execute 'getUserMedia' on 'MediaDevices': At least one of audio and video must be requested");
        } catch (error) {
          return Promise.reject(error);
        }
        // The browser's own call answers a frame like this one with a SecurityError, which no website is given.
        if (!caps.capture) return Promise.reject(new DOMException("Permission denied", "NotAllowedError"));
        if (asked.camera) payload.camera = asked.camera;
        if (asked.microphone) payload.microphone = asked.microphone;
        return askCapture(payload).then(function (answer) { return openedStream(answer, asked); });
      };
    });
    method(MediaDevices.prototype, "enumerateDevices", function (own) {
      return function enumerateDevices() {
        if (!caps.capture) return call(own, this, arguments);
        return askCapture({ op: "devices" }).then(function (answer) {
          return answer.devices.map(function (device) {
            var info = Object.create(InputDeviceInfo.prototype);
            Object.keys(device).forEach(function (name) {
              Object.defineProperty(info, name, { value: device[name], enumerable: true });
            });
            Object.defineProperty(info, "toJSON", { value: function () { return copied(device); } });
            return info;
          });
        });
      };
    });
    method(Permissions.prototype, "query", function (own) {
      return function query(descriptor) {
        var name = descriptor && descriptor.name;
        var asked = call(own, this, arguments);
        if (!caps.capture || (name !== "camera" && name !== "microphone")) return asked;
        return asked.then(function (status) {
          Object.defineProperty(status, "state", { get: function () { return capture.permissions[name]; }, enumerable: true });
          capture.asked.push({ name: name, status: status });
          return status;
        });
      };
    });
    getter(MediaStreamTrack.prototype, "label", function (source) { return source.facts.label; });
    getter(MediaStreamTrack.prototype, "muted", function (source) { return source.muted; });
    trackMethod("getSettings", function (source) { return copied(source.facts.settings); });
    trackMethod("getCapabilities", function (source) { return copied(source.facts.capabilities); });
    trackMethod("getConstraints", function (source) { return copied(source.constraints); });
    trackMethod("applyConstraints", function (source, track, args) {
      if (track.readyState === "ended") return Promise.resolve();
      var constraints = plainConstraints(args[0]);
      return askCapture({ op: "constrain", track: source.id, constraints: constraints }).then(function (answer) {
        source.constraints = constraints;
        source.facts = answer.facts;
      });
    });
    trackMethod("stop", function (source, track, args, own) {
      call(own, track, []);
      source.copies = source.copies.filter(function (copy) { return copy !== track; });
      if (source.copies.length || !source.stream.sources[source.id]) return;
      source.stream.port.postMessage({ type: "stop", track: source.id });
      endSource(source);
    });
    trackMethod("clone", function (source, track, args, own) {
      var copy = call(own, track, []);
      Object.setPrototypeOf(copy, MediaStreamTrack.prototype);
      capture.tracks.set(copy, source);
      if (copy.readyState === "live") source.copies.push(copy);
      return copy;
    });
    // The browser's own clone copies each track without calling the track's clone above.
    method(MediaStream.prototype, "clone", function (own) {
      return function clone() {
        var tracks = this.getTracks();
        if (!tracks.some(function (track) { return capture.tracks.has(track); })) return call(own, this, arguments);
        return new MediaStream(tracks.map(function (track) { return track.clone(); }));
      };
    });
  })();
`;
