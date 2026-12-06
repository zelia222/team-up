/* 组队吧 · 落地页交互 */
(() => {
  "use strict";

  const header = document.getElementById("siteHeader");
  const onScroll = () => {
    if (!header) return;
    header.classList.toggle("is-scrolled", window.scrollY > 8);
  };
  onScroll();
  window.addEventListener("scroll", onScroll, { passive: true });

  // 卡片轻微跟随鼠标倾斜（仅桌面、且用户未要求减少动效）
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const fine = window.matchMedia("(hover: hover) and (pointer: fine)").matches;
  if (!reduce && fine) {
    document.querySelectorAll(".feature, .step-card, .showcase").forEach((card) => {
      card.addEventListener("pointermove", (e) => {
        const r = card.getBoundingClientRect();
        const x = (e.clientX - r.left) / r.width - 0.5;
        const y = (e.clientY - r.top) / r.height - 0.5;
        card.style.transform = `translateY(-4px) rotateX(${(-y * 2.4).toFixed(2)}deg) rotateY(${(x * 2.8).toFixed(2)}deg)`;
      });
      card.addEventListener("pointerleave", () => {
        card.style.transform = "";
      });
    });
  }

  // 如果已经登录，顶栏按钮直接进大厅
  try {
    const raw = localStorage.getItem("zudui.session");
    if (raw) {
      const session = JSON.parse(raw);
      if (session && session.nick) {
        document.querySelectorAll('a[href="login.html"]').forEach((a) => {
          a.href = "app.html";
        });
        document.querySelectorAll('a[href="login.html?mode=register"]').forEach((a) => {
          a.href = "app.html";
          a.textContent = "进入大厅";
        });
      }
    }
  } catch {
    /* 忽略损坏的本地数据 */
  }
})();