import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Clapperboard,
  Info,
  ChevronLeft,
  ChevronRight,
  X,
  Maximize,
  EyeOff,
  Play,
  Pause,
} from "lucide-react";
import "./presentation.css";

type Figure = number | null | undefined;
type Slide = {
  largeDetail?: boolean;
  context?: string;
  info?: string;
  title: string;
  note: string;
  labels: string[];
  values: Figure[];
  unit?: string;
  detail?: string[];
  calculation?: string[];
  display?: string[];
};
type Props = {
  prepare?: () => Slide[];
  seconds?: number;
  palette?: string[];
  topic: string;
  context: string;
  slides: Slide[];
};
export const money = (x: number) =>
  Math.round(x).toLocaleString("fr-FR") + " €";
export const percentVideo = (x: Figure) =>
  x == null || !Number.isFinite(x)
    ? "TRI indisponible"
    : "TRI net " +
      x.toLocaleString("fr-FR", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }) +
      " %";
const colors = ["#69b4ff", "#c49aff", "#38e5bc", "#ffcc7b", "#ff98b4"];
function figure(v: Figure, unit = "€") {
  if (v == null || !Number.isFinite(v)) return "N/D";
  const n = unit === "€" ? Math.round(v) : v;
  return (
    n.toLocaleString("fr-FR", { maximumFractionDigits: 2 }).replace("-", "−") +
    (unit ? " " + unit : "")
  );
}
export default function Presentation(props: Props) {
  const [deck, setDeck] = useState<Props | null>(null);
  if (
    !deck &&
    !props.prepare &&
    !props.slides.some((s) =>
      s.values.some((v) => v != null && Number.isFinite(v)),
    )
  )
    return null;
  return (
    <>
      <button
        className="mxfilm-launch"
        type="button"
        onClick={() =>
          setDeck(props.prepare ? { ...props, slides: props.prepare() } : props)
        }
        aria-haspopup="dialog"
      >
        <Clapperboard size={18} aria-hidden="true" />
        Mode présentation
      </button>
      {deck &&
        createPortal(
          <Studio {...deck} close={() => setDeck(null)} />,
          document.body,
        )}
    </>
  );
}

function Studio({
  slides,
  context,
  topic,
  seconds = 7,
  palette = colors,
  close,
}: Props & { close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null),
    screen = useRef<HTMLDivElement>(null);
  const [wide, setWide] = useState(false),
    [cam, setCam] = useState(false),
    [clean, setClean] = useState(false);
  const [index, go] = useState(0),
    [auto, play] = useState(false),
    [scale, fit] = useState(0);
  const [error, warn] = useState("");
  const slide = slides[index],
    last = slides.length - 1;
  const [explaining, explain] = useState(false);
  function toggleInfo() {
    play(false);
    explain(!explaining);
  }
  const signed = slide.values.some((v) => v != null && v < 0);
  const max = Math.max(
    0,
    ...slide.values.map((v) =>
      v != null && Number.isFinite(v) ? Math.abs(v) : 0,
    ),
  );
  function jump(i: number) {
    explain(false);
    play(false);
    go(Math.max(0, Math.min(last, i)));
  }
  function run() {
    if (!seconds) return;
    explain(false);
    if (index === last && !auto) go(0);
    play(!auto);
  }
  async function full() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch {
      warn("Plein écran indisponible. Utilisez le plein écran du navigateur.");
    }
  }
  useLayoutEffect(() => {
    const el = ref.current!,
      body = document.body,
      previous = body.style.overflow;
    const before = document.fullscreenElement;
    body.style.overflow = "hidden";
    el.showModal();
    return () => {
      el.close();
      body.style.overflow = previous;
      if (!before && document.fullscreenElement === document.documentElement)
        void document.exitFullscreen().catch(() => {});
    };
  }, []);
  useLayoutEffect(() => {
    const el = screen.current!;
    const update = () =>
      fit(
        Math.min(
          el.clientWidth / (wide ? 1920 : 1080),
          el.clientHeight / (wide ? 1080 : 1920),
        ),
      );
    const ro = new ResizeObserver(update);
    ro.observe(el);
    update();
    return () => ro.disconnect();
  }, [wide, clean, cam]);
  useLayoutEffect(() => {
    // Keep the risk line and webcam reservation clear even for long labels.
    const panel =
      screen.current!.querySelector<HTMLElement>(".mxfilm-content")!;

    for (const el of Array.from(
      panel.querySelectorAll<HTMLElement>(
        ".mxfilm-value,.mxfilm-name,.mxfilm-title,.mxfilm-note,.mxfilm-detail,.mxfilm-context",
      ),
    )) {
      el.style.removeProperty("font-size");
    }
    for (let pass = 0; pass < 12; pass++) {
      const items = Array.from(panel.children) as HTMLElement[];
      const needed =
        items.reduce((sum, n) => sum + n.offsetHeight, 0) +
        (items.length - 1) * parseFloat(getComputedStyle(panel).rowGap);
      const vertical = needed > panel.clientHeight - 32;
      const bad = Array.from(
        panel.querySelectorAll<HTMLElement>(".mxfilm-row"),
      ).filter((n) => n.scrollWidth > n.clientWidth + 1);
      if (!vertical && !bad.length) break;
      for (const box of vertical ? [panel] : bad) {
        box
          .querySelectorAll<HTMLElement>(
            ".mxfilm-value,.mxfilm-name,.mxfilm-title,.mxfilm-note,.mxfilm-detail,.mxfilm-context",
          )
          .forEach((el) => {
            el.style.fontSize =
              Math.floor(parseFloat(getComputedStyle(el).fontSize) * 0.93) +
              "px";
          });
      }
    }
  }, [wide, cam, index, explaining]);
  useEffect(() => {
    if (!auto) return;
    if (index === last) {
      play(false);
      return;
    }
    const id = window.setTimeout(() => go(index + 1), seconds * 1000);
    return () => window.clearTimeout(id);
  }, [index, auto, last, seconds]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (
        (e.key === " " || e.key === "Enter") &&
        e.target instanceof HTMLButtonElement &&
        e.target.hasAttribute("data-film-info")
      )
        return;
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      const k = e.key.toLowerCase();
      if (
        k === "arrowright" ||
        k === "arrowdown" ||
        k === " " ||
        k === "pagedown"
      )
        jump(index + 1);
      else if (k === "arrowleft" || k === "arrowup" || k === "pageup")
        jump(index - 1);
      else if (k === "home") jump(0);
      else if (k === "end") jump(last);
      else if (k === "0" && last === 9) jump(last);
      else if (/^[1-9]$/.test(k) && +k <= last + 1) jump(+k - 1);
      else if (k === "i" && slide.info) toggleInfo();
      else if (k === "escape" && explaining) explain(false);
      else if (k === "h") setClean(!clean);
      else if (k === "v") setCam(!cam);
      else if (k === "f") void full();
      else if (k === "p") run();
      else if (k === "o") setWide(!wide);
      else if (k === "escape") close();
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  });
  return (
    <dialog
      ref={ref}
      aria-label="Mode présentation MaximusSCPI"
      className="mxfilm"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      {!clean && (
        <div className="mxfilm-tools">
          <button
            type="button"
            aria-pressed={!wide}
            onClick={() => setWide(false)}
          >
            9:16
          </button>
          <button
            type="button"
            aria-pressed={wide}
            onClick={() => setWide(true)}
          >
            16:9
          </button>
          <button
            type="button"
            aria-pressed={cam}
            onClick={() => setCam(!cam)}
            title="Réserver un espace pour la caméra (V)"
          >
            Espace caméra
          </button>
          <button
            type="button"
            onClick={full}
            aria-label="Plein écran"
            title="Plein écran (F)"
          >
            <Maximize size={17} />
          </button>
          <button
            type="button"
            onClick={() => setClean(true)}
            title="H ou toucher l’image pour réafficher"
          >
            <EyeOff size={17} />
            Masquer
          </button>
          <button
            type="button"
            onClick={close}
            aria-label="Quitter la présentation"
          >
            <X size={19} />
          </button>
        </div>
      )}
      <div
        ref={screen}
        className="mxfilm-screen"
        onClick={() => setClean(!clean)}
      >
        <div
          className={
            "mxfilm-stage" + (wide ? " wide" : "") + (cam ? " camera" : "")
          }
          style={{ transform: "scale(" + scale + ")" }}
          aria-live="polite"
        >
          <div className="mxfilm-brand">
            <img
              src="/Maximus logo 250x50 4.svg"
              alt="MaximusSCPI"
              width="340"
              height="68"
            />
            <div>
              {String(index + 1).padStart(2, "0")}{" "}
              <span>/ {String(slides.length).padStart(2, "0")}</span>
            </div>
          </div>
          <div className="mxfilm-progress">
            {slides.map((_, i) => (
              <i
                key={i}
                style={{ background: i <= index ? "#35e4b7" : "#27435b" }}
              />
            ))}
          </div>
          <div className="mxfilm-content" data-large={slide.largeDetail} key={index}>
            <div className="mxfilm-topic">{topic}</div>
            <div className="mxfilm-title" role="heading" aria-level={2}>
              {slide.title}
            </div>
            <div className="mxfilm-context">{slide.context ?? context}</div>
            <div className="mxfilm-rows" data-count={slide.values.length}>
              {slide.values.map((v, i) => {
                const pct =
                  max && v != null && Number.isFinite(v)
                    ? (100 * Math.abs(v)) / max
                    : 0;
                const amount = slide.display?.[i] ?? figure(v, slide.unit);
                return (
                  <div
                    key={i}
                    className="mxfilm-row"
                    style={{
                      borderColor: palette[i],
                      animationDelay: i * 140 + "ms",
                    }}
                  >
                    <div className="mxfilm-name" style={{ color: palette[i] }}>
                      {slide.labels[i]}
                    </div>
                    <div
                      className={
                        "mxfilm-value" + (amount.length > 11 ? " long" : "")
                      }
                    >
                      {amount}
                    </div>
                    {slide.detail && (
                      <div className="mxfilm-detail">
                        {explaining && slide.calculation
                          ? slide.calculation[i]
                          : slide.detail[i]}
                      </div>
                    )}
                    {!slide.display && (
                      <div
                        className={
                          signed ? "mxfilm-track signed" : "mxfilm-track"
                        }
                        aria-hidden="true"
                      >
                        <div
                          style={{
                            width: (signed ? pct / 2 : pct) + "%",
                            marginLeft:
                              (signed
                                ? v != null && v < 0
                                  ? 50 - pct / 2
                                  : 50
                                : 0) + "%",
                            transformOrigin:
                              v != null && v < 0 ? "right" : "left",
                            background: palette[i],
                            animationDelay: 150 + i * 140 + "ms",
                          }}
                        />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
            <div className="mxfilm-note">
              {explaining && slide.info ? slide.info : slide.note}
            </div>
          </div>
          {cam && (
            <div className="mxfilm-camera" aria-hidden="true">
              {!clean && "Espace caméra"}
            </div>
          )}
          <div className="mxfilm-risk">
            Simulation indicative · Capital, revenus et liquidité non garantis.
          </div>
        </div>
      </div>
      {!clean && (
        <div className="mxfilm-bottom">
          <div className="mxfilm-tools">
            <button
              type="button"
              aria-label="Écran précédent"
              disabled={!index}
              onClick={() => jump(index - 1)}
            >
              <ChevronLeft size={18} />
            </button>
            <span>
              {index + 1} / {slides.length}
            </span>
            <button
              type="button"
              aria-label="Écran suivant"
              disabled={index === last}
              onClick={() => jump(index + 1)}
            >
              <ChevronRight size={18} />
            </button>
            {slide.info && (
              <button
                type="button"
                data-film-info=""
                aria-label="Expliquer le calcul"
                title="Expliquer le calcul (I)"
                aria-pressed={explaining}
                onClick={toggleInfo}
              >
                <Info size={19} aria-hidden="true" />
              </button>
            )}
            {last > 0 && (
              <button
                type="button"
                disabled={!seconds}
                aria-pressed={auto}
                onClick={run}
              >
                {auto ? <Pause size={16} /> : <Play size={16} />}
                {auto ? "Pause" : seconds ? `Auto · ${seconds} s` : "Manuel"}
              </button>
            )}
          </div>
          <div>
            {error ||
              "← → Naviguer · H ou clic sur l’image pour les commandes · F Plein écran · Échap Quitter"}
          </div>
        </div>
      )}
    </dialog>
  );
}

export function series(
  labels: string[],
  items: [string, Figure[], string, string?][],
): Slide[] {
  return items.map(([title, values, note, unit]) => ({
    title,
    values,
    note,
    unit,
    labels,
  }));
}
