import { useState } from "react";

const snowflakes = Array.from({ length: 26 }, (_, index) => index);

export function OberChristmasExperience() {
  const [snowEnabled, setSnowEnabled] = useState(true);
  const [messageOpen, setMessageOpen] = useState(false);

  return (
    <>
      <div className={`ober-xmas-snow ${snowEnabled ? "is-active" : "is-paused"}`} aria-hidden="true">
        {snowflakes.map((flake) => (
          <span
            className="ober-xmas-flake"
            key={flake}
            style={{
              left: `${(flake * 37 + 7) % 100}%`,
              animationDelay: `${(flake * 0.73) % 12}s`,
              animationDuration: `${10 + (flake % 8) * 1.7}s`,
              opacity: 0.38 + (flake % 5) * 0.12,
              fontSize: `${7 + (flake % 5) * 3}px`,
            }}
          >
            ❄
          </span>
        ))}
      </div>

      <aside className="ober-xmas-corner" aria-label="Celebración navideña de Ober">
        {messageOpen && (
          <div className="ober-xmas-message" role="status">
            ¡Jo, jo, jo! Que la magia de la Navidad te acompañe en cada viaje. 🎁
          </div>
        )}
        <button
          type="button"
          className="ober-xmas-santa-button"
          onClick={() => setMessageOpen((open) => !open)}
          aria-expanded={messageOpen}
          aria-label="Toca a Santa para recibir un saludo navideño"
        >
          <span className="ober-xmas-santa-art" aria-hidden="true">
            <svg viewBox="0 0 92 92" role="img">
              <defs>
                <linearGradient id="oberSantaCoat" x1="0" x2="1" y1="0" y2="1">
                  <stop offset="0" stopColor="#ff6861" />
                  <stop offset="1" stopColor="#bd202d" />
                </linearGradient>
              </defs>
              <path d="M13 85c2-19 14-29 33-29s31 10 33 29" fill="url(#oberSantaCoat)" stroke="#fff1e8" strokeWidth="3" />
              <path d="M26 71c8 7 32 7 40 0" fill="none" stroke="#fff" strokeWidth="7" strokeLinecap="round" />
              <ellipse cx="46" cy="43" rx="27" ry="26" fill="#ffd1ad" />
              <path d="M20 42c2 18 11 31 26 31s25-13 27-31c-5 10-15 15-27 15S26 52 20 42Z" fill="#fff" />
              <path d="M22 34c-4-19 13-29 31-25 10 2 17 9 17 19-14-5-31-4-48 6Z" fill="#c91f2b" />
              <path d="M20 34c15-9 34-12 52-5l-2 9c-17-6-34-5-51 4Z" fill="#fff" />
              <circle cx="67" cy="13" r="9" fill="#fff" />
              <circle cx="37" cy="42" r="2.8" fill="#38251f" />
              <circle cx="55" cy="42" r="2.8" fill="#38251f" />
              <path d="M40 51c4 4 9 4 13 0" fill="none" stroke="#a84c40" strokeWidth="2.5" strokeLinecap="round" />
              <path d="M31 49c-2 7-1 13 4 16M61 49c2 7 1 13-4 16" fill="none" stroke="#fff" strokeWidth="7" strokeLinecap="round" />
              <path d="M42 58c3 2 7 2 10 0" fill="none" stroke="#fff" strokeWidth="4" strokeLinecap="round" />
            </svg>
            <span className="ober-xmas-sparkle">✦</span>
          </span>
          <span className="ober-xmas-greeting">
            <strong>¡Feliz Navidad!</strong>
            <small>Santa llegó a Ober</small>
          </span>
          <span className="ober-xmas-tap" aria-hidden="true">✧</span>
        </button>
        <button
          type="button"
          className="ober-xmas-snow-toggle"
          onClick={() => setSnowEnabled((enabled) => !enabled)}
          aria-pressed={snowEnabled}
        >
          {snowEnabled ? "Pausar nieve" : "Activar nieve"} <span aria-hidden="true">❄</span>
        </button>
      </aside>

      <style>{`
        .ober-xmas-snow{position:fixed;inset:0;z-index:24;overflow:hidden;pointer-events:none;contain:strict}
        .ober-xmas-flake{position:absolute;top:-24px;color:#fff;text-shadow:0 0 8px #c9f2ffb8;will-change:transform;animation-name:ober-xmas-fall;animation-timing-function:linear;animation-iteration-count:infinite}
        .ober-xmas-snow.is-paused .ober-xmas-flake{animation-play-state:paused}
        @keyframes ober-xmas-fall{0%{transform:translate3d(0,-5vh,0) rotate(0deg)}50%{transform:translate3d(22px,52vh,0) rotate(180deg)}100%{transform:translate3d(-16px,110vh,0) rotate(360deg)}}
        .ober-xmas-corner{position:fixed;right:max(14px,env(safe-area-inset-right));bottom:calc(18px + env(safe-area-inset-bottom));z-index:25;display:flex;flex-direction:column;align-items:flex-end;gap:7px;pointer-events:none;font-family:"DM Sans",Arial,sans-serif}
        .ober-xmas-santa-button{pointer-events:auto;display:flex;align-items:center;gap:9px;min-width:174px;padding:8px 12px 8px 7px;border:1px solid #f7d88c99;border-radius:18px;background:linear-gradient(135deg,#193c2b 0%,#10271f 100%);color:#fff8e9;box-shadow:0 8px 28px #0006,0 0 24px #f6d68b25;cursor:pointer;animation:ober-xmas-float 3.8s ease-in-out infinite}
        .ober-xmas-santa-art{position:relative;display:grid;place-items:center;width:55px;height:55px;flex:none;border-radius:15px;background:radial-gradient(circle at 50% 35%,#fff7e8 0%,#f4dba9 100%);overflow:visible}
        .ober-xmas-santa-art svg{width:58px;height:58px;filter:drop-shadow(0 3px 3px #5b241e35)}
        .ober-xmas-sparkle{position:absolute;top:-6px;right:-5px;color:#ffe58c;font-size:19px;text-shadow:0 0 9px #ffe58c}
        .ober-xmas-greeting{display:grid;gap:3px;text-align:left}
        .ober-xmas-greeting strong{font-size:12px;letter-spacing:.1px;color:#ffe7a8}
        .ober-xmas-greeting small{font-size:10px;color:#d4e5d5}
        .ober-xmas-tap{margin-left:auto;color:#ffe7a8;font-size:20px}
        .ober-xmas-snow-toggle{pointer-events:auto;border:1px solid #e8d69a55;border-radius:999px;padding:6px 10px;background:#14281feF;color:#f6eac8;font-size:9px;font-weight:700;box-shadow:0 4px 14px #0004;cursor:pointer}
        .ober-xmas-snow-toggle span{margin-left:4px;color:#bceaff}
        .ober-xmas-message{max-width:240px;padding:11px 13px;border:1px solid #f2d58a88;border-radius:14px;background:#fff8e9;color:#28412e;font-size:11px;line-height:1.5;box-shadow:0 8px 28px #0004;animation:ober-xmas-pop .22s ease-out}
        @keyframes ober-xmas-float{0%,100%{transform:translateY(0)}50%{transform:translateY(-5px)}}
        @keyframes ober-xmas-pop{from{opacity:0;transform:translateY(7px) scale(.96)}to{opacity:1;transform:translateY(0) scale(1)}}
        @media(max-width:600px){.ober-xmas-corner{right:10px;bottom:calc(12px + env(safe-area-inset-bottom))}.ober-xmas-santa-button{min-width:158px;padding:6px 9px 6px 6px;border-radius:15px}.ober-xmas-santa-art{width:47px;height:47px}.ober-xmas-santa-art svg{width:51px;height:51px}.ober-xmas-greeting strong{font-size:11px}.ober-xmas-greeting small{font-size:9px}.ober-xmas-snow-toggle{font-size:8px}}
        @media(prefers-reduced-motion:reduce){.ober-xmas-flake,.ober-xmas-santa-button{animation:none!important}.ober-xmas-snow.is-active .ober-xmas-flake{opacity:.55}}
      `}</style>
    </>
  );
}
