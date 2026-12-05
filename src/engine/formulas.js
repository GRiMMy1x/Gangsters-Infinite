function xpRequiredForLevel(level) {
  return Math.floor(120 * Math.pow(level, 1.65));
}

function getItemMastery(itemXp) {
  const xp = Number(itemXp) || 0;
  if (xp >= 10000) return { tier: 'Expert', bonusPct: 25, progressPct: 100 };
  if (xp >= 1000) return { tier: 'Proficient', bonusPct: 10, progressPct: Math.min(99, Math.round(((xp - 1000) / 9000) * 100)) };
  if (xp >= 100) return { tier: 'Competent', bonusPct: 5, progressPct: Math.min(99, Math.round(((xp - 100) / 900) * 100)) };
  if (xp >= 10) return { tier: 'Advanced Beginner', bonusPct: 2.5, progressPct: Math.min(99, Math.round(((xp - 10) / 90) * 100)) };
  return { tier: 'Novice', bonusPct: 0, progressPct: Math.min(99, Math.round((xp / 10) * 100)) };
}

// Regular & Hard Core Gym gain: at full awake & 1.0x city, 1 energy = 5 stat points (e.g. 74 energy = 370 points)
function calcGymGain(energySpent, awake, maxAwake, cityMultiplier = 1.0, hardCore = false) {
  if (awake <= 0 || energySpent <= 0) return 0;
  const awakeRatio = Math.max(0, Math.min(1, awake / Math.max(100, maxAwake)));
  const awakeFactor = 0.25 + 0.75 * awakeRatio;
  const hcMult = hardCore ? 2.5 : 1.0;
  const gain = energySpent * 5.0 * awakeFactor * cityMultiplier * hcMult;
  return Math.max(1, Math.round(gain));
}

// Super Gym: equivalent to training 10x at full Energy & full Awake (e.g. 359 max_energy * 5 * 10 = 17,950)
function calcSuperGymGain(maxEnergy, cityMultiplier = 1.0) {
  return Math.max(50, Math.round(maxEnergy * 5.0 * 10 * cityMultiplier));
}

function calcCrimeSuccessChance(effectiveSpeed, userLevel, crime) {
  const skill = (userLevel * 12) + (effectiveSpeed * 1.15);
  const ratio = skill / Math.max(1, crime.difficulty);
  return Math.max(15, Math.min(96, Math.round(18 + ratio * 52)));
}

function randomInt(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function formatMoney(amount) {
  return '$' + Math.floor(Number(amount) || 0).toLocaleString('en-US');
}

function formatDuration(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hrs > 0) return `${hrs}h ${mins}m ${secs}s`;
  if (mins > 0) return `${mins}m ${secs}s`;
  return `${secs}s`;
}

module.exports = {
  xpRequiredForLevel,
  getItemMastery,
  calcGymGain,
  calcSuperGymGain,
  calcCrimeSuccessChance,
  randomInt,
  formatMoney,
  formatDuration,
};
