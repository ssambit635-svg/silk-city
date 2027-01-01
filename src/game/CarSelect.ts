import { CARS } from './config';

/*
 * Vehicle selection ("garage") screen.
 *
 * A LibreCorsa-style showcase: one card per car with a three-bar spec readout
 * (power / grip / balance), keyboard + pointer selectable. Choosing a card
 * tells the game which GLB + paint + powertrain to load, then the start button
 * hands off to the race.
 */

export type CarEntry = (typeof CARS)[number];

export class CarSelect {
  private el: HTMLElement;
  private list: HTMLElement;
  private backBtn: HTMLButtonElement;
  private startBtn: HTMLButtonElement;
  private index = 0;
  private onPick: (c: CarEntry) => void;
  private onBack: () => void;
  private onStart: () => void;

  constructor(
    onPick: (c: CarEntry) => void,
    onBack: () => void,
    onStart: () => void,
  ) {
    this.el = document.getElementById('carselect')!;
    this.list = document.getElementById('cs-list')!;
    this.backBtn = document.getElementById('cs-back') as HTMLButtonElement;
    this.startBtn = document.getElementById('cs-start') as HTMLButtonElement;
    this.onPick = onPick;
    this.onBack = onBack;
    this.onStart = onStart;

    this.render();
    this.backBtn.addEventListener('click', () => this.onBack());
    this.startBtn.addEventListener('click', () => this.onStart());
    window.addEventListener('keydown', (e) => {
      if (this.el.classList.contains('hidden')) return;
      if (e.code === 'ArrowDown' || e.code === 'ArrowRight') { e.preventDefault(); this.select((this.index + 1) % CARS.length); }
      if (e.code === 'ArrowUp' || e.code === 'ArrowLeft') { e.preventDefault(); this.select((this.index - 1 + CARS.length) % CARS.length); }
      if (e.code === 'Enter') { e.preventDefault(); this.onStart(); }
      if (e.code === 'Escape') { e.preventDefault(); this.onBack(); }
    });
  }

  get selected(): CarEntry {
    return CARS[this.index];
  }

  private render() {
    this.list.innerHTML = CARS.map((c, i) => {
      const bars = (['POWER', 'GRIP', 'BAL'] as const).map((label, k) => {
        const v = Math.round(c.stats[k] * 100);
        return `<div class="cs-stat"><span>${label}</span>
          <span class="cs-bar"><i style="width:${v}%"></i></span></div>`;
      }).join('');
      return `<button class="cs-card" role="option" data-i="${i}" aria-selected="${i === this.index}">
        <div class="cs-name">${c.label}</div>
        <div class="cs-model">${c.sub}</div>
        <div class="cs-stats">${bars}</div>
      </button>`;
    }).join('');
    for (const btn of Array.from(this.list.querySelectorAll<HTMLButtonElement>('.cs-card'))) {
      btn.addEventListener('click', () => this.select(Number(btn.dataset.i)));
      btn.addEventListener('dblclick', () => this.onStart());
    }
  }

  select(i: number) {
    this.index = i;
    for (const btn of Array.from(this.list.querySelectorAll<HTMLButtonElement>('.cs-card'))) {
      btn.setAttribute('aria-selected', String(Number(btn.dataset.i) === i));
    }
    this.onPick(CARS[i]);
  }

  show() {
    this.el.classList.remove('hidden');
    this.select(this.index);
    (this.list.querySelector<HTMLButtonElement>('.cs-card[aria-selected="true"]'))?.focus();
  }

  hide() {
    this.el.classList.add('hidden');
  }

  get visible(): boolean {
    return !this.el.classList.contains('hidden');
  }
}
