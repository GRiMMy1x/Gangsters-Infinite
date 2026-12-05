function getItemSvg(name, category) {
  const n = (name || '').toLowerCase();

  if (n.includes('dynamite') || n.includes('bomb')) {
    return `<svg viewBox="0 0 80 54" width="76" height="52">
      <g transform="rotate(-18 40 27)">
        <rect x="14" y="14" width="44" height="8" rx="3" fill="#b91c1c" stroke="#450a0a" stroke-width="1.2"/>
        <rect x="12" y="22" width="46" height="8" rx="3" fill="#dc2626" stroke="#450a0a" stroke-width="1.2"/>
        <rect x="14" y="30" width="44" height="8" rx="3" fill="#991b1b" stroke="#450a0a" stroke-width="1.2"/>
        <rect x="26" y="13" width="4" height="26" fill="#1f2937"/>
        <rect x="44" y="13" width="4" height="26" fill="#1f2937"/>
        <path d="M58 26 Q68 20 72 12" fill="none" stroke="#d1d5db" stroke-width="1.5"/>
        <circle cx="72" cy="11" r="3" fill="#facc15"/>
      </g>
    </svg>`;
  }
  if (n.includes('crow')) {
    return `<svg viewBox="0 0 80 54" width="76" height="52">
      <path d="M16 42 L56 14 Q64 9 67 16 Q62 18 59 17 L20 45 Z" fill="#60a5fa" stroke="#1e3a8a" stroke-width="1.5"/>
      <path d="M14 43 L20 46 L12 49 Z" fill="#93c5fd"/>
    </svg>`;
  }
  if (n.includes('flash light')) {
    return `<svg viewBox="0 0 80 54" width="76" height="52">
      <polygon points="54,18 76,10 76,44 54,36" fill="rgba(234,179,8,0.22)"/>
      <rect x="12" y="21" width="34" height="12" rx="2" fill="#374151" stroke="#6b7280" stroke-width="1.2"/>
      <polygon points="46,19 56,16 56,38 46,35" fill="#4b5563" stroke="#9ca3af" stroke-width="1.2"/>
      <rect x="24" y="19" width="6" height="3" fill="#eab308"/>
    </svg>`;
  }
  if (n.includes('mask') || n.includes('balaclava')) {
    return `<svg viewBox="0 0 80 54" width="76" height="52">
      <path d="M16 24 Q40 12 64 24 Q60 40 40 38 Q20 40 16 24 Z" fill="#1f2937" stroke="#4b5563" stroke-width="1.5"/>
      <ellipse cx="30" cy="27" rx="7" ry="4" fill="#090a0c" stroke="#6b7280" stroke-width="1"/>
      <ellipse cx="50" cy="27" rx="7" ry="4" fill="#090a0c" stroke="#6b7280" stroke-width="1"/>
    </svg>`;
  }
  if (n.includes('van')) {
    return `<svg viewBox="0 0 90 54" width="84" height="52">
      <path d="M10 36 L10 18 Q12 13 20 13 L64 13 L78 24 L80 36 Z" fill="#1f2937" stroke="#6b7280" stroke-width="1.5"/>
      <polygon points="62,16 74,24 62,24" fill="#93c5fd" opacity="0.7"/>
      <rect x="16" y="17" width="16" height="7" fill="#374151"/>
      <rect x="36" y="17" width="16" height="7" fill="#374151"/>
      <circle cx="24" cy="38" r="6.5" fill="#111" stroke="#9ca3af" stroke-width="2"/>
      <circle cx="66" cy="38" r="6.5" fill="#111" stroke="#9ca3af" stroke-width="2"/>
    </svg>`;
  }
  if (n.includes('gt-z') || n.includes('coupe') || n.includes('getaway') || n.includes('maybach')) {
    return `<svg viewBox="0 0 90 54" width="84" height="52">
      <path d="M8 35 L16 24 L34 17 L58 17 L76 25 L83 35 Z" fill="#b45309" stroke="#eab308" stroke-width="1.5"/>
      <polygon points="35,19 56,19 66,25 28,25" fill="#111827"/>
      <circle cx="24" cy="36" r="6.5" fill="#111" stroke="#d1d5db" stroke-width="2"/>
      <circle cx="67" cy="36" r="6.5" fill="#111" stroke="#d1d5db" stroke-width="2"/>
    </svg>`;
  }
  if (n.includes('chopper') || n.includes('ninja')) {
    return `<svg viewBox="0 0 90 54" width="84" height="52">
      <circle cx="20" cy="37" r="8" fill="none" stroke="#9ca3af" stroke-width="2.5"/>
      <circle cx="70" cy="37" r="8" fill="none" stroke="#9ca3af" stroke-width="2.5"/>
      <path d="M20 37 L38 24 L54 24 L70 37 M48 24 L56 14 L63 14" fill="none" stroke="#e5e7eb" stroke-width="2.2"/>
      <ellipse cx="44" cy="23" rx="9" ry="4" fill="#eab308"/>
    </svg>`;
  }
  if (n.includes('bus') || n.includes('apc')) {
    return `<svg viewBox="0 0 90 54" width="84" height="52">
      <rect x="10" y="13" width="70" height="23" rx="3" fill="#d1d5db" stroke="#374151" stroke-width="1.5"/>
      <rect x="14" y="17" width="62" height="7" fill="#1e3a8a"/>
      <circle cx="24" cy="38" r="6" fill="#111" stroke="#6b7280" stroke-width="2"/>
      <circle cx="66" cy="38" r="6" fill="#111" stroke="#6b7280" stroke-width="2"/>
    </svg>`;
  }
  if (n.includes('eagle') || n.includes('1911') || n.includes('derringer') || n.includes('pistol') || n.includes('revolver')) {
    const gold = n.includes('gold');
    return `<svg viewBox="0 0 80 54" width="76" height="52">
      <rect x="20" y="16" width="42" height="10" rx="2" fill="${gold ? '#eab308' : '#9ca3af'}" stroke="#1f2937" stroke-width="1.3"/>
      <polygon points="22,26 32,26 27,42 17,42" fill="${gold ? '#ca8a04' : '#374151'}" stroke="#111" stroke-width="1.2"/>
    </svg>`;
  }
  if (n.includes('mini') || n.includes('tommy') || n.includes('barret') || n.includes('ak-47') || n.includes('sniper') || n.includes('flame') || n.includes('carbine')) {
    return `<svg viewBox="0 0 84 54" width="80" height="52">
      <rect x="10" y="21" width="58" height="8" rx="2" fill="#4b5563" stroke="#111" stroke-width="1.3"/>
      <rect x="52" y="19" width="22" height="12" rx="1" fill="#374151" stroke="#9ca3af" stroke-width="1"/>
      <rect x="26" y="29" width="7" height="13" fill="#1f2937"/>
      <rect x="42" y="29" width="7" height="13" fill="#1f2937"/>
    </svg>`;
  }
  if (n.includes('tactical') || n.includes('vest') || n.includes('armor') || n.includes('suit') || n.includes('jacket') || n.includes('ghillie')) {
    const orange = n.includes('jump');
    return `<svg viewBox="0 0 80 54" width="76" height="52">
      <path d="M24 12 L34 10 L40 16 L46 10 L56 12 L62 24 L54 27 L52 44 L28 44 L26 27 L18 24 Z" fill="${orange ? '#ea580c' : '#374151'}" stroke="#9ca3af" stroke-width="1.3"/>
    </svg>`;
  }
  if (n.includes('helmet') || n.includes('hat') || n.includes('fedora')) {
    return `<svg viewBox="0 0 80 54" width="76" height="52">
      <ellipse cx="40" cy="34" rx="28" ry="6" fill="#1f2937" stroke="#6b7280" stroke-width="1.2"/>
      <path d="M22 33 C24 15, 56 15, 58 33 Z" fill="#111827" stroke="#6b7280" stroke-width="1.3"/>
    </svg>`;
  }
  if (n.includes('dollar') || n.includes('dice') || n.includes('signet')) {
    return `<svg viewBox="0 0 80 54" width="76" height="52">
      <circle cx="40" cy="27" r="16" fill="#d1d5db" stroke="#4b5563" stroke-width="2"/>
      <text x="40" y="33" text-anchor="middle" font-size="18" font-weight="900" fill="#1f2937">$</text>
    </svg>`;
  }
  if (n.includes('shiv') || n.includes('knife') || n.includes('katana') || n.includes('saw') || n.includes('scythe') || n.includes('stiletto')) {
    return `<svg viewBox="0 0 80 54" width="76" height="52">
      <line x1="16" y1="42" x2="64" y2="12" stroke="#e5e7eb" stroke-width="3.5" stroke-linecap="round"/>
      <line x1="14" y1="44" x2="26" y2="36" stroke="#b45309" stroke-width="5" stroke-linecap="round"/>
    </svg>`;
  }

  if (category === 'vehicle') {
    return `<svg viewBox="0 0 90 54" width="84" height="52"><rect x="14" y="20" width="62" height="15" rx="4" fill="#374151" stroke="#9ca3af" stroke-width="1.5"/><circle cx="26" cy="37" r="6" fill="#111" stroke="#fff" stroke-width="1.5"/><circle cx="64" cy="37" r="6" fill="#111" stroke="#fff" stroke-width="1.5"/></svg>`;
  }
  if (category === 'armor' || category === 'gadget') {
    return `<svg viewBox="0 0 80 54" width="76" height="52"><path d="M40 10 L60 18 L56 36 L40 46 L24 36 L20 18 Z" fill="#1e293b" stroke="#eab308" stroke-width="1.8"/></svg>`;
  }
  return `<svg viewBox="0 0 80 54" width="76" height="52"><rect x="18" y="21" width="44" height="10" rx="2" fill="#4b5563" stroke="#d1d5db" stroke-width="1.3"/><rect x="22" y="31" width="9" height="12" fill="#1f2937"/></svg>`;
}

function getMedalSvg(medalKey) {
  const palettes = {
    kingpin_slayer: { ribbon: '#0f766e', disc: '#94a3b8', icon: '☠' },
    crowbar_breaker: { ribbon: '#1e3a8a', disc: '#60a5fa', icon: '⚒' },
    ghost_hunter: { ribbon: '#ca8a04', disc: '#facc15', icon: '❖' },
    deadeye_shot: { ribbon: '#3f6212', disc: '#84cc16', icon: '⊕' },
    shadow_blade: { ribbon: '#111827', disc: '#e5e7eb', icon: '忍' },
    viper_venom: { ribbon: '#be185d', disc: '#f472b6', icon: '⚔' },
    turbo_king: { ribbon: '#b45309', disc: '#f59e0b', icon: '⚡' },
    harbor_watch: { ribbon: '#15803d', disc: '#22c55e', icon: '⚓' },
    iron_curtain: { ribbon: '#9a3412', disc: '#f97316', icon: '☣' },
    cartel_bane: { ribbon: '#991b1b', disc: '#dc2626', icon: '★' },
    reaper_bane: { ribbon: '#374151', disc: '#9ca3af', icon: '☠' },
    architect_fall: { ribbon: '#1d4ed8', disc: '#eab308', icon: '♛' },
    bomb_squad: { ribbon: '#4d7c0f', disc: '#a3e635', icon: '💣' },
    cage_champion: { ribbon: '#7f1d1d', disc: '#f59e0b', icon: '🏆' },
    city_master: { ribbon: '#78350f', disc: '#eab308', icon: '★' },
  };
  const p = palettes[medalKey] || { ribbon: '#78350f', disc: '#eab308', icon: '★' };
  return `<svg viewBox="0 0 54 64" width="48" height="58">
    <polygon points="12,2 24,2 30,26 22,26" fill="${p.ribbon}"/>
    <polygon points="42,2 30,2 24,26 32,26" fill="#111827"/>
    <circle cx="27" cy="40" r="17" fill="#1f2937" stroke="#d1d5db" stroke-width="2.5"/>
    <circle cx="27" cy="40" r="13" fill="${p.disc}" opacity="0.88"/>
    <text x="27" y="45" text-anchor="middle" font-size="11" font-weight="900" fill="#fff">${p.icon}</text>
  </svg>`;
}

function getTrophySvg(trophyTitle) {
  return `<svg viewBox="0 0 110 175" width="102" height="162">
    <defs>
      <linearGradient id="goldGrad" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#fef08a"/>
        <stop offset="45%" stop-color="#eab308"/>
        <stop offset="100%" stop-color="#854d0e"/>
      </linearGradient>
    </defs>
    <circle cx="55" cy="22" r="9" fill="url(#goldGrad)"/>
    <path d="M42 34 L68 34 L64 68 L60 115 L50 115 L46 68 Z" fill="url(#goldGrad)"/>
    <path d="M42 36 L36 58 L46 62 M68 36 L74 58 L64 62" fill="none" stroke="url(#goldGrad)" stroke-width="5" stroke-linecap="round"/>
    <ellipse cx="55" cy="117" rx="20" ry="5" fill="url(#goldGrad)"/>
    <rect x="26" y="121" width="58" height="44" rx="3" fill="#111317" stroke="#4b5563" stroke-width="1.5"/>
    <rect x="32" y="128" width="46" height="28" fill="#ca8a04" stroke="#fef08a" stroke-width="1"/>
    <text x="55" y="140" text-anchor="middle" font-family="Georgia, serif" font-size="8.5" font-weight="900" fill="#111">INFINITE</text>
    <text x="55" y="151" text-anchor="middle" font-family="Georgia, serif" font-size="7.5" font-weight="900" fill="#111">${(trophyTitle || 'RANKED').toUpperCase()}</text>
  </svg>`;
}

function getAchievementSvg(achKey) {
  const map = {
    lvl_10: '⭐', lvl_25: '🌟', lvl_50: '👑', lvl_100: '💎',
    wars_10: '🔫', wars_100: '⚔️', ff_10: '👊', ff_100: '🥊',
    crimes_25: '💰', crimes_250: '💵', mugs_10: '🎭', mugs_100: '🦝',
    kills_10: '💀', kills_100: '☠️', busts_10: '⛓️', arrests_10: '🚔',
    races_10: '🏎️', bank_1m: '💲', bank_100m: '🏦', ops_10: '🎯',
  };
  const glyph = map[achKey] || '🏅';
  return `<div class="ach-emblem">${glyph}</div>`;
}

module.exports = {
  getItemSvg,
  getMedalSvg,
  getTrophySvg,
  getAchievementSvg,
};
