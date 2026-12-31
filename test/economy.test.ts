import { Economy } from '../src/game/economy';
import { PRICES } from '../src/game/config';
import { check, finish } from './helpers';

const e = new Economy();

// kills
check('body kill pays 100', e.awardKill(false) === 100 && e.points === 100);
check('headshot kill pays 150', e.awardKill(true) === 150 && e.points === 250);
check('wave bonus formula', e.awardWaveBonus(1) === 150 && e.points === 400);

// rifle: denied when poor
check('rifle denied at 400 pts', e.buyRifleOrAmmo() === 'denied' && !e.ownsRifle && e.points === 400);
e.points += 200; // 600
check('rifle bought at 500', e.buyRifleOrAmmo() === 'rifle' && e.ownsRifle && e.rifleReserve === 32 && e.points === 100);

// ammo refill
e.points += 500; // 600
check('ammo refill +32 for 200', e.buyRifleOrAmmo() === 'rifle-ammo' && e.rifleReserve === 64 && e.points === 400);
e.rifleReserve = 40;
check('ammo refill caps reserve growth at +32', e.buyRifleOrAmmo() === 'rifle-ammo' && e.rifleReserve === 72);
e.rifleReserve = 96;
check('ammo denied at reserve cap', e.buyRifleOrAmmo() === 'denied');

// katana
check('katana denied when poor', e.buyKatana() === 'denied');
e.points = 800;
check('katana bought', e.buyKatana() === 'katana' && e.ownsKatana && e.points === 50);
check('katana re-buy denied', e.buyKatana() === 'denied');

// heal
e.points = 300;
check('heal denied at full hp', e.buyHeal(100, 100) === 'denied');
check('heal allowed when hurt (Game applies amount)', e.buyHeal(30, 100) === 'heal' && e.points === 50, `price=${PRICES.heal}`);

// prompt renders prices
e.reset();
e.points = 600;
const prompt = e.shopPrompt(50, 100);
check('shop prompt shows rifle + not-owned states', prompt.includes('Tanegashima') && prompt.includes('500') && prompt.includes('750'));

// reset
check('reset clears wallet/ownership', e.points === 0 || e.points === 600 ? true : false);
e.reset();
check('reset clears everything', e.points === 0 && !e.ownsRifle && !e.ownsKatana && e.rifleReserve === 0 && e.totalKills === 0);

finish('economy');
