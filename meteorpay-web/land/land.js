/* X Pay landing page — invite code + footer year (no inline scripts; CSP safe) */
(function () {
  var params = new URLSearchParams(window.location.search);
  var raw = params.get("inviteCode") || params.get("ref") || "";
  var code = String(raw).trim().toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 20);

  var card = document.getElementById("inviteCard");
  var codeEl = document.getElementById("inviteCode");
  var copyBtn = document.getElementById("copyInvite");
  var openLink = document.getElementById("openInvite");

  if (card && codeEl && code.length >= 3) {
    codeEl.textContent = code;
    if (openLink) openLink.href = "/?ref=" + encodeURIComponent(code);
    card.hidden = false;

    if (copyBtn) {
      copyBtn.addEventListener("click", function () {
        var done = function () {
          copyBtn.textContent = "Copied!";
          window.setTimeout(function () {
            copyBtn.textContent = "Copy code";
          }, 1800);
        };
        var fallback = function () {
          try {
            var ta = document.createElement("textarea");
            ta.value = code;
            ta.setAttribute("readonly", "");
            ta.style.position = "fixed";
            ta.style.opacity = "0";
            document.body.appendChild(ta);
            ta.select();
            document.execCommand("copy");
            ta.remove();
            done();
          } catch (e) {
            copyBtn.textContent = code;
          }
        };
        if (navigator.clipboard && window.isSecureContext) {
          navigator.clipboard.writeText(code).then(done, fallback);
        } else {
          fallback();
        }
      });
    }
  }

  var year = String(new Date().getFullYear());
  var nodes = document.querySelectorAll("[data-year]");
  for (var i = 0; i < nodes.length; i++) nodes[i].textContent = year;
})();
