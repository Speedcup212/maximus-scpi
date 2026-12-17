const getRadarBlocks = (scope: ParentNode = document): HTMLElement[] =>
  Array.from(scope.querySelectorAll<HTMLElement>('[data-comparative-score]'));

const replaceLeafText = (block: HTMLElement) => {
  const isMobile = window.matchMedia('(max-width: 639px)').matches;

  block.querySelectorAll<SVGTextElement>('svg text').forEach((element) => {
    const text = element.textContent?.trim() ?? '';
    let replacement: string | null = null;

    if (/^Rendement(?:\s+\d+)?$/.test(text)) replacement = 'Rendement';
    else if (/^Secteurs(?:\s+\d+)?$/.test(text)) replacement = 'Secteurs';
    else if (/^(?:Géographie|Géo\.)(?:\s+\d+)?$/.test(text)) replacement = isMobile ? 'Géo.' : 'Géographie';
    else if (/^(?:Qualité|Solidité)(?:\s+\d+)?$/.test(text)) replacement = 'Qualité';
    else if (/^(?:Taille|Capitalisation|Capital\.)(?:\s+\d+)?$/.test(text)) {
      replacement = isMobile ? 'Capital.' : 'Capitalisation';
    }

    if (replacement && text !== replacement) element.textContent = replacement;
  });
};

const applyMobileLayoutFix = (block: HTMLElement) => {
  const isMobile = window.matchMedia('(max-width: 639px)').matches;
  const wrapper = block.querySelector<HTMLElement>('.recharts-wrapper');
  const surface = block.querySelector<SVGElement>('.recharts-surface');
  const chartContainer = wrapper?.parentElement as HTMLElement | null;

  if (wrapper) wrapper.style.overflow = 'visible';
  if (surface) surface.style.overflow = 'visible';

  if (chartContainer) {
    chartContainer.style.boxSizing = 'border-box';
    chartContainer.style.paddingLeft = isMobile ? '14px' : '';
    chartContainer.style.paddingRight = isMobile ? '14px' : '';
  }

  block.querySelectorAll<SVGTextElement>('.recharts-polar-angle-axis-tick-value').forEach((tick) => {
    tick.style.fontSize = isMobile ? '9.5px' : '';
    tick.style.fontWeight = '600';
  });
};

export const normalizeComparatorRadarUx = () => {
  if (typeof window === 'undefined') return;

  getRadarBlocks().forEach((block) => {
    replaceLeafText(block);
    applyMobileLayoutFix(block);
  });
};

export const observeComparatorRadarUx = () => {
  if (typeof window === 'undefined' || typeof MutationObserver === 'undefined') {
    return () => undefined;
  }

  let frame: number | null = null;
  const schedule = () => {
    if (frame !== null) cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      frame = null;
      normalizeComparatorRadarUx();
    });
  };

  schedule();

  const observer = new MutationObserver(schedule);
  observer.observe(document.body, {
    childList: true,
    subtree: true,
    characterData: true,
  });

  window.addEventListener('resize', schedule);

  return () => {
    observer.disconnect();
    window.removeEventListener('resize', schedule);
    if (frame !== null) cancelAnimationFrame(frame);
  };
};
