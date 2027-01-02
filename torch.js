/* Night light: adds a flashlight button whenever a rear camera is running.
   Add this line before </body> in index.html:  <script src="/torch.js" defer></script> */
(function () {
  "use strict";
  var md = navigator.mediaDevices;
  if (!md || !md.getUserMedia) return;
  var orig = md.getUserMedia.bind(md);
  var tracks = [];
  var torchOn = false, autoUsed = false, darkSince = 0;
  var autoOn = true;
  var wrap, btn, autoBtn, note, noteTimer;
  try { autoOn = localStorage.getItem("jx_autotorch") !== "0"; } catch (e) {}

  md.getUserMedia = function (c) {
    return orig(c).then(function (s) {
      s.getVideoTracks().forEach(function (t) { tracks.push(t); });
      autoUsed = false; darkSince = 0; torchOn = false;
      return s;
    });
  };

  function liveTrack() {
    tracks = tracks.filter(function (t) { return t.readyState === "live"; });
    return tracks[tracks.length - 1] || null;
  }
  function canTorch(t) {
    try { var c = t.getCapabilities ? t.getCapabilities() : {}; return !!(c && c.torch); }
    catch (e) { return false; }
  }
  function say(msg) {
    if (!note) return;
    note.textContent = msg; note.style.display = "block";
    clearTimeout(noteTimer);
    noteTimer = setTimeout(function () { note.style.display = "none"; }, 4500);
  }
  function setTorch(t, on) {
    return t.applyConstraints({ advanced: [{ torch: on }] }).then(
      function () { torchOn = on; paint(); return true; },
      function () { say("This phone won't let the app use the flashlight."); return false; }
    );
  }
  function luma(t) {
    var vids = document.querySelectorAll("video");
    for (var i = 0; i < vids.length; i++) {
      var v = vids[i], s = v.srcObject;
      if (s && s.getVideoTracks && s.getVideoTracks().indexOf(t) >= 0 && v.videoWidth > 0) {
        try {
          var c = document.createElement("canvas"); c.width = c.height = 16;
          var x = c.getContext("2d"); x.drawImage(v, 0, 0, 16, 16);
          var d = x.getImageData(0, 0, 16, 16).data, sum = 0;
          for (var j = 0; j < d.length; j += 4) sum += 0.3 * d[j] + 0.59 * d[j + 1] + 0.11 * d[j + 2];
          return sum / (d.length / 4);
        } catch (e) { return null; }
      }
    }
    return null;
  }

  function build() {
    if (wrap || !document.body) return;
    wrap = document.createElement("div");
    wrap.setAttribute("style", "position:fixed;right:12px;bottom:96px;z-index:99999;display:none;flex-direction:column;align-items:flex-end;gap:6px;font-family:system-ui,sans-serif");
    note = document.createElement("div");
    note.setAttribute("style", "display:none;max-width:220px;background:#3a2a12;color:#fff;border-radius:12px;padding:8px 10px;font-size:13px");
    btn = document.createElement("button");
    btn.type = "button"; btn.setAttribute("aria-label", "Flashlight");
    btn.setAttribute("style", "width:56px;height:56px;border-radius:50%;border:0;font-size:26px;box-shadow:0 2px 10px rgba(0,0,0,.35)");
    autoBtn = document.createElement("button");
    autoBtn.type = "button";
    autoBtn.setAttribute("style", "border:0;border-radius:12px;padding:4px 10px;font-size:12px;background:rgba(0,0,0,.6);color:#fff");
    btn.onclick = function () {
      var t = liveTrack(); if (!t) return;
      if (!canTorch(t)) { say("This phone won't let the app use the flashlight."); return; }
      autoUsed = true;
      setTorch(t, !torchOn);
    };
    autoBtn.onclick = function () {
      autoOn = !autoOn;
      try { localStorage.setItem("jx_autotorch", autoOn ? "1" : "0"); } catch (e) {}
      say(autoOn ? "Night light will switch on by itself when it is dark." : "Night light is manual now.");
      paint();
    };
    wrap.appendChild(note); wrap.appendChild(btn); wrap.appendChild(autoBtn);
    document.body.appendChild(wrap);
    paint();
  }
  function paint() {
    if (!btn) return;
    btn.textContent = "\uD83D\uDD26";
    btn.style.background = torchOn ? "#ffd54a" : "#173d29";
    btn.style.color = torchOn ? "#000" : "#fff";
    autoBtn.textContent = autoOn ? "Auto night light: on" : "Auto night light: off";
  }
  function tick() {
    build();
    var t = liveTrack();
    if (!wrap) return;
    if (!t) { torchOn = false; darkSince = 0; wrap.style.display = "none"; return; }
    wrap.style.display = "flex";
    var ok = canTorch(t);
    btn.style.opacity = ok ? "1" : "0.5";
    if (!ok) { paint(); return; }
    try { var s = t.getSettings(); if (s && typeof s.torch === "boolean") torchOn = s.torch; } catch (e) {}
    paint();
    if (autoOn && !autoUsed && !torchOn) {
      var l = luma(t);
      if (l !== null && l < 50) {
        darkSince = darkSince || Date.now();
        if (Date.now() - darkSince > 3000) {
          autoUsed = true;
          setTorch(t, true).then(function (done) { if (done) say("It is dark, so the night light is on. Tap the button to turn it off."); });
        }
      } else { darkSince = 0; }
    }
  }
  setInterval(tick, 1000);
})();
