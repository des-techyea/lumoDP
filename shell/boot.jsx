/* DPtoolkit shell host script. Loaded by After Effects when the panel opens.
   The real host engine lives in the versioned payload and is loaded by the panel with LumoBoot.load(). */
var LumoBoot = LumoBoot || {};
LumoBoot.load = function (files) {
  var errors = [];
  for (var i = 0; i < files.length; i++) {
    try {
      var f = new File(files[i]);
      if (!f.exists) { errors.push("missing: " + files[i]); continue; }
      $.evalFile(f);
    } catch (e) {
      errors.push(files[i] + ": " + e.toString() + (e.line ? " (line " + e.line + ")" : ""));
    }
  }
  return errors.length ? "ERR:" + errors.join("\n") : "OK";
};
