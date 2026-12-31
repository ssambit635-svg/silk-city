import { BOMB, POINTS, PRICES } from './config';

/*
 * Points wallet + shrine-step shop. Pure logic, unit-tested headless.
 * Game passes player hp/maxHp for heals.
 */

export type BuyResult = 'rifle' | 'rifle-ammo' | 'katana' | 'heal' | 'denied';

export class Economy {
  points = 0;
  ownsRifle = false;
  rifleReserve = 0;
  ownsKatana = false;
  bombs = 0;
  totalKills = 0;
  headshotKills = 0;

  reset() {
    this.points = 0;
    this.ownsRifle = false;
    this.rifleReserve = 0;
    this.ownsKatana = false;
    this.bombs = 0;
    this.totalKills = 0;
    this.headshotKills = 0;
  }

  awardKill(headshot: boolean) {
    const pts = headshot ? POINTS.headshotKill : POINTS.kill;
    this.points += pts;
    this.totalKills++;
    if (headshot) this.headshotKills++;
    return pts;
  }

  awardWaveBonus(wave: number) {
    const pts = POINTS.waveBonus(wave);
    this.points += pts;
    return pts;
  }

  /** E key at the buy pad: rifle first time, then ammo refills. */
  buyRifleOrAmmo(): BuyResult {
    if (!this.ownsRifle) {
      if (this.points < PRICES.rifle) return 'denied';
      this.points -= PRICES.rifle;
      this.ownsRifle = true;
      this.rifleReserve = 32;
      return 'rifle';
    }
    if (this.points < PRICES.rifleAmmo || this.rifleReserve >= 96) return 'denied';
    this.points -= PRICES.rifleAmmo;
    this.rifleReserve = Math.min(128, this.rifleReserve + 32);
    return 'rifle-ammo';
  }

  buyKatana(): BuyResult {
    if (this.ownsKatana || this.points < PRICES.katana) return 'denied';
    this.points -= PRICES.katana;
    this.ownsKatana = true;
    return 'katana';
  }

  buyBomb(): boolean {
    if (this.bombs >= BOMB.maxCarry || this.points < BOMB.price) return false;
    this.points -= BOMB.price;
    this.bombs++;
    return true;
  }

  useBomb(): boolean {
    if (this.bombs <= 0) return false;
    this.bombs--;
    return true;
  }

  buyHeal(currentHp: number, maxHp: number): BuyResult {
    if (currentHp >= maxHp || this.points < PRICES.heal) return 'denied';
    this.points -= PRICES.heal;
    return 'heal';
  }

  /** Prompt lines for the buy pad, given current hp. */
  shopPrompt(currentHp: number, maxHp: number): string {
    const line = (key: string, label: string, price: number, afford: boolean, owned?: boolean) =>
      owned
        ? `<b>${key}</b> ${label} — owned`
        : `<b>${key}</b> ${label} <b>${price}</b>${afford ? '' : ' (need more points)'}`;
    const rifleLine = this.ownsRifle
      ? line('E', `Rifle ammo +32`, PRICES.rifleAmmo, this.points >= PRICES.rifleAmmo)
      : line('E', `Buy Tanegashima rifle`, PRICES.rifle, this.points >= PRICES.rifle);
    const katanaLine = line('Q', `Buy Katana`, PRICES.katana, this.points >= PRICES.katana, this.ownsKatana);
    const healLine = line('C', `Heal +${PRICES.healAmount}`, PRICES.heal, this.points >= PRICES.heal && currentHp < maxHp, currentHp >= maxHp);
    const bombLine = this.bombs >= BOMB.maxCarry
      ? `<b>F</b> Bombs — full (${this.bombs})`
      : `<b>F</b> Bomb <b>${BOMB.price}</b>${this.points >= BOMB.price ? '' : ' (need more points)'} <span style="opacity:.75">[throw: F]</span>`;
    return `${rifleLine} &nbsp;·&nbsp; ${katanaLine} &nbsp;·&nbsp; ${healLine} &nbsp;·&nbsp; ${bombLine}`;
  }
}
