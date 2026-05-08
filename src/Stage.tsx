import {ReactElement, useState} from "react";
import {StageBase, StageResponse, InitialData, Message} from "@chub-ai/stages-ts";
import {LoadResponse} from "@chub-ai/stages-ts/dist/types/load";

type PartyMember = {
    name: string;
    hp: number;
    maxHp: number;
    statusEffects: string[];
};

type MessageStateType = {
    hp: number;
    maxHp: number;
    mp: number;
    maxMp: number;
    level: number;
    xp: number;
    xpToNext: number;
    gold: number;
    attack: number;
    defense: number;
    inventory: string[];
    statusEffects: string[];
    combatLog: string[];
    party: { [characterId: string]: PartyMember };
};

type ConfigType = {
    playerClass: string;
    difficulty: string;
    startingHp: number;
};

type InitStateType = {
    playerClass: string;
    playerName: string;
};

type ChatStateType = null;

const CLASS_STATS: { [key: string]: { hp: number; mp: number; attack: number; defense: number } } = {
    Warrior: { hp: 120, mp: 20,  attack: 15, defense: 12 },
    Mage:    { hp: 70,  mp: 100, attack: 8,  defense: 5  },
    Rogue:   { hp: 90,  mp: 40,  attack: 20, defense: 7  },
    Cleric:  { hp: 90,  mp: 80,  attack: 8,  defense: 8  },
};

const DIFFICULTY_MULTIPLIER: { [key: string]: number } = {
    Easy:   0.5,
    Normal: 1.0,
    Hard:   1.5,
};

function parseNumber(text: string, patterns: RegExp[]): number | null {
    for (const pattern of patterns) {
        const match = text.match(pattern);
        if (match) return parseInt(match[1], 10);
    }
    return null;
}

function parseItems(text: string): string[] {
    const items: string[] = [];
    const patterns = [
        /(?:find|found|receive|received|obtain|obtained|pick up|picked up)\s+(?:a|an|the)?\s*([A-Z][a-z]+(?: [A-Z]?[a-z]+){0,3})/g,
        /(?:you\s+)?(?:gain|gains)\s+(?:a|an|the)?\s*([A-Z][a-z]+(?: [A-Z]?[a-z]+){0,3})\s+(?:item|weapon|armor|potion|scroll|ring|amulet)/gi,
    ];
    for (const pattern of patterns) {
        let match;
        while ((match = pattern.exec(text)) !== null) {
            items.push(match[1]);
        }
    }
    return [...new Set(items)];
}

function parseStatusEffects(text: string): { add: string[]; remove: string[] } {
    const statusKeywords = ['poisoned', 'stunned', 'blessed', 'cursed', 'burned', 'frozen', 'blinded', 'enraged', 'hasted', 'silenced'];
    const add: string[] = [];
    const remove: string[] = [];
    const lower = text.toLowerCase();
    for (const status of statusKeywords) {
        if (lower.includes(`no longer ${status}`) || lower.includes(`cured of ${status}`) || lower.includes(`recovered from ${status}`)) {
            remove.push(status);
        } else if (lower.includes(status)) {
            add.push(status);
        }
    }
    return { add, remove };
}

// Bar component defined outside Stage to avoid recreation on every render
function StatBar({ value, max, color, label }: { value: number; max: number; color: string; label: string }) {
    const pct = Math.max(0, Math.min(100, (value / max) * 100));
    return (
        <div style={{ marginBottom: 6 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10, color: '#c9a84c', marginBottom: 2 }}>
                <span>{label}</span>
                <span>{value}/{max}</span>
            </div>
            <div style={{ background: 'rgba(255,255,255,0.1)', borderRadius: 3, height: 8, overflow: 'visible' }}>
                <div style={{
                    width: `${pct}%`,
                    height: '100%',
                    background: color,
                    borderRadius: 3,
                    transition: 'width 0.3s ease',
                }} />
            </div>
        </div>
    );
}

function PartyCard({ member }: { member: PartyMember }) {
    const hpPct = Math.max(0, Math.min(100, (member.hp / member.maxHp) * 100));
    const hpColor = hpPct > 50 ? '#4caf50' : hpPct > 25 ? '#ff9800' : '#f44336';
    return (
        <div style={{
            background: 'rgba(255,255,255,0.05)',
            border: '1px solid rgba(201,168,76,0.3)',
            borderRadius: 4,
            padding: '6px 8px',
            marginBottom: 4,
        }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4 }}>
                <div style={{
                    width: 22, height: 22, borderRadius: '50%',
                    background: 'rgba(201,168,76,0.3)',
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    fontSize: 11, color: '#c9a84c', fontWeight: 'bold',
                }}>
                    {member.name.charAt(0).toUpperCase()}
                </div>
                <span style={{ fontSize: 11, color: '#e8d5a0', fontWeight: 'bold' }}>{member.name}</span>
            </div>
            <div style={{ background: 'rgba(255,255,255,0.1)', borderRadius: 3, height: 6 }}>
                <div style={{ width: `${hpPct}%`, height: '100%', background: hpColor, borderRadius: 3, transition: 'width 0.3s ease' }} />
            </div>
            <div style={{ fontSize: 9, color: '#999', marginTop: 2 }}>{member.hp}/{member.maxHp} HP</div>
            {member.statusEffects.length > 0 && (
                <div style={{ fontSize: 9, color: '#ff9800', marginTop: 2 }}>
                    {member.statusEffects.join(', ')}
                </div>
            )}
        </div>
    );
}

function RPGPanel({ state, isOpen, onToggle }: {
    state: MessageStateType;
    isOpen: boolean;
    onToggle: () => void;
}) {
    const hpPct = (state.hp / state.maxHp) * 100;
    const hpColor = hpPct > 50
        ? 'linear-gradient(90deg, #c62828, #e53935)'
        : hpPct > 25
        ? 'linear-gradient(90deg, #e65100, #ef6c00)'
        : 'linear-gradient(90deg, #4a0000, #7b0000)';

    const partyMembers = Object.values(state.party || {});

    return (
        <div style={{
            position: 'fixed',
            top: 0,
            right: 0,
            height: '100vh',
            width: 220,
            display: 'flex',
            flexDirection: 'column',
            zIndex: 1000,
        }}>
            {/* Toggle Tab */}
            <button
                onClick={onToggle}
                style={{
                    background: 'rgba(10,5,20,0.92)',
                    border: '1px solid #c9a84c',
                    borderRight: 'none',
                    borderRadius: '6px 0 0 6px',
                    color: '#c9a84c',
                    cursor: 'pointer',
                    fontSize: 11,
                    fontWeight: 'bold',
                    letterSpacing: 1,
                    padding: '6px 10px',
                    alignSelf: 'flex-start',
                    marginTop: 12,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 4,
                    position: 'absolute',
                    left: -68,
                    top: 0,
                    whiteSpace: 'nowrap',
                }}
            >
                ⚔ RPG {isOpen ? '▶' : '◀'}
            </button>

            {/* Panel Content */}
            <div style={{
                flex: 1,
                background: 'rgba(10,5,20,0.92)',
                border: '1px solid #c9a84c',
                borderRight: 'none',
                borderTop: 'none',
                overflowY: 'auto',
                padding: 12,
                display: isOpen ? 'flex' : 'none',
                flexDirection: 'column',
                gap: 8,
                fontSize: 12,
                color: '#e8d5a0',
                fontFamily: 'Georgia, serif',
            }}>
                {/* Player Header */}
                <div style={{
                    borderBottom: '1px solid rgba(201,168,76,0.4)',
                    paddingBottom: 8,
                    marginBottom: 4,
                }}>
                    <div style={{ color: '#c9a84c', fontWeight: 'bold', fontSize: 13 }}>
                        ⚔ Level {state.level}
                    </div>
                    <div style={{ fontSize: 10, color: '#999', marginTop: 2 }}>
                        XP: {state.xp} / {state.xpToNext}
                    </div>
                    <div style={{
                        background: 'rgba(255,255,255,0.1)',
                        borderRadius: 3,
                        height: 4,
                        marginTop: 4,
                    }}>
                        <div style={{
                            width: `${Math.min(100, (state.xp / state.xpToNext) * 100)}%`,
                            height: '100%',
                            background: 'linear-gradient(90deg, #2e7d32, #66bb6a)',
                            borderRadius: 3,
                            transition: 'width 0.3s ease',
                        }} />
                    </div>
                </div>

                {/* HP Bar */}
                <StatBar value={state.hp} max={state.maxHp} color={hpColor} label="HP" />

                {/* MP Bar */}
                <StatBar
                    value={state.mp}
                    max={state.maxMp}
                    color="linear-gradient(90deg, #1565c0, #42a5f5)"
                    label="MP"
                />

                {/* Stats Row */}
                <div style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    background: 'rgba(255,255,255,0.05)',
                    borderRadius: 4,
                    padding: '5px 8px',
                    fontSize: 11,
                }}>
                    <span>⚔ {state.attack}</span>
                    <span>🛡 {state.defense}</span>
                    <span>💰 {state.gold}g</span>
                </div>

                {/* Status Effects */}
                {state.statusEffects.length > 0 && (
                    <div style={{
                        background: 'rgba(255,152,0,0.1)',
                        border: '1px solid rgba(255,152,0,0.3)',
                        borderRadius: 4,
                        padding: '4px 8px',
                        fontSize: 10,
                        color: '#ff9800',
                    }}>
                        ◈ {state.statusEffects.join(' · ')}
                    </div>
                )}

                {/* Inventory */}
                {state.inventory.length > 0 && (
                    <div>
                        <div style={{ color: '#c9a84c', fontSize: 10, fontWeight: 'bold', marginBottom: 4, letterSpacing: 1 }}>
                            INVENTORY
                        </div>
                        <div style={{
                            background: 'rgba(255,255,255,0.03)',
                            borderRadius: 4,
                            padding: '4px 8px',
                            maxHeight: 80,
                            overflowY: 'auto',
                        }}>
                            {state.inventory.map((item, i) => (
                                <div key={i} style={{ fontSize: 10, color: '#ccc', lineHeight: 1.6 }}>• {item}</div>
                            ))}
                        </div>
                    </div>
                )}

                {/* Party */}
                {partyMembers.length > 0 && (
                    <div>
                        <div style={{ color: '#c9a84c', fontSize: 10, fontWeight: 'bold', marginBottom: 4, letterSpacing: 1 }}>
                            PARTY
                        </div>
                        {partyMembers.map((member, i) => (
                            <PartyCard key={i} member={member} />
                        ))}
                    </div>
                )}

                {/* Combat Log */}
                {state.combatLog.length > 0 && (
                    <div>
                        <div style={{ color: '#c9a84c', fontSize: 10, fontWeight: 'bold', marginBottom: 4, letterSpacing: 1 }}>
                            COMBAT LOG
                        </div>
                        <div style={{
                            background: 'rgba(0,0,0,0.3)',
                            borderRadius: 4,
                            padding: '4px 8px',
                            maxHeight: 100,
                            overflowY: 'auto',
                        }}>
                            {state.combatLog.map((entry, i) => (
                                <div key={i} style={{ fontSize: 10, color: '#aaa', lineHeight: 1.6 }}>› {entry}</div>
                            ))}
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
}

export class Stage extends StageBase<InitStateType, ChatStateType, MessageStateType, ConfigType> {

    rpgState: MessageStateType;
    characterNames: { [id: string]: string };

    constructor(data: InitialData<InitStateType, ChatStateType, MessageStateType, ConfigType>) {
        super(data);
        const { characters, users, config, messageState } = data;

        // Build character name map from chat participants
        this.characterNames = {};
        for (const [id, char] of Object.entries(characters)) {
            const name = (char as any).name || (char as any).display_name || id;
            this.characterNames[id] = name;
        }

        if (messageState != null) {
            this.rpgState = messageState as MessageStateType;
            // Ensure party is populated for characters present now
            for (const [id, char] of Object.entries(characters)) {
                if (!this.rpgState.party[id]) {
                    const name = this.characterNames[id];
                    this.rpgState.party[id] = { name, hp: 80, maxHp: 80, statusEffects: [] };
                }
            }
        } else {
            const cls = (config as any)?.playerClass || 'Warrior';
            const base = CLASS_STATS[cls] || CLASS_STATS['Warrior'];
            const startHp = (config as any)?.startingHp || base.hp;
            const party: { [id: string]: PartyMember } = {};
            for (const [id] of Object.entries(characters)) {
                party[id] = { name: this.characterNames[id], hp: 80, maxHp: 80, statusEffects: [] };
            }
            this.rpgState = {
                hp: startHp,
                maxHp: startHp,
                mp: base.mp,
                maxMp: base.mp,
                level: 1,
                xp: 0,
                xpToNext: 100,
                gold: 0,
                attack: base.attack,
                defense: base.defense,
                inventory: [],
                statusEffects: [],
                combatLog: [],
                party,
            };
        }
    }

    async load(): Promise<Partial<LoadResponse<InitStateType, ChatStateType, MessageStateType>>> {
        return {
            success: true,
            error: null,
            initState: null,
            chatState: null,
        };
    }

    async setState(state: MessageStateType): Promise<void> {
        if (state != null) {
            this.rpgState = state;
        }
    }

    async beforePrompt(userMessage: Message): Promise<Partial<StageResponse<ChatStateType, MessageStateType>>> {
        const { content } = userMessage;
        const statBlock = [
            `[RPG STATE: HP ${this.rpgState.hp}/${this.rpgState.maxHp} | MP ${this.rpgState.mp}/${this.rpgState.maxMp} | LVL ${this.rpgState.level} | ATK ${this.rpgState.attack} | DEF ${this.rpgState.defense} | Gold ${this.rpgState.gold}g]`,
            this.rpgState.statusEffects.length > 0 ? `[STATUS EFFECTS: ${this.rpgState.statusEffects.join(', ')}]` : '',
            this.rpgState.inventory.length > 0 ? `[INVENTORY: ${this.rpgState.inventory.join(', ')}]` : '',
            `[INSTRUCTIONS: Narrate RPG outcomes naturally. When combat occurs specify damage as numbers (e.g. "takes 15 damage", "deals 22 damage"). When items are found name them. When XP is earned specify amount (e.g. "gain 50 XP"). When gold is found specify amount. Use character names when party members are involved in combat.]`,
        ].filter(Boolean).join('\n');

        return {
            stageDirections: statBlock,
            messageState: { ...this.rpgState },
            modifiedMessage: null,
            systemMessage: null,
            error: null,
            chatState: null,
        };
    }

    async afterResponse(botMessage: Message): Promise<Partial<StageResponse<ChatStateType, MessageStateType>>> {
        const { content } = botMessage;
        const text = content || '';
        const diff: string[] = [];
        const difficulty = 1.0; // Could read from config if needed

        // Player HP damage
        const dmgTaken = parseNumber(text, [
            /(?:you\s+)?(?:take|takes|receive|lost?|suffer)\s+(\d+)\s+(?:damage|hp|hit points)/i,
            /(\d+)\s+damage\s+(?:to\s+you|dealt\s+to\s+(?:you|the\s+player))/i,
        ]);
        if (dmgTaken != null) {
            const actual = Math.round(Math.max(1, dmgTaken * difficulty - this.rpgState.defense * 0.2));
            this.rpgState.hp = Math.max(0, this.rpgState.hp - actual);
            diff.push(`Took ${actual} dmg`);
        }

        // Player HP healing
        const healed = parseNumber(text, [
            /(?:heal|restore|recover)\s+(?:you\s+for\s+)?(\d+)\s+(?:hp|health|hit points)/i,
            /(?:you\s+)?(?:regain|restore)\s+(\d+)\s+(?:hp|health)/i,
            /(\d+)\s+(?:hp|health)\s+(?:is\s+)?(?:restored|healed)/i,
        ]);
        if (healed != null) {
            this.rpgState.hp = Math.min(this.rpgState.maxHp, this.rpgState.hp + healed);
            diff.push(`Healed ${healed} HP`);
        }

        // XP gain
        const xpGain = parseNumber(text, [
            /(?:gain|earn|receive|earned?)\s+(\d+)\s+(?:xp|experience|exp)/i,
            /(\d+)\s+(?:xp|experience\s+points?|exp)\s+(?:gained|earned|rewarded)/i,
        ]);
        if (xpGain != null) {
            this.rpgState.xp += xpGain;
            diff.push(`+${xpGain} XP`);
            while (this.rpgState.xp >= this.rpgState.xpToNext) {
                this.rpgState.xp -= this.rpgState.xpToNext;
                this.rpgState.level += 1;
                this.rpgState.xpToNext = this.rpgState.level * 100;
                this.rpgState.maxHp += 10;
                this.rpgState.hp = this.rpgState.maxHp;
                this.rpgState.maxMp += 5;
                this.rpgState.mp = this.rpgState.maxMp;
                this.rpgState.attack += 2;
                this.rpgState.defense += 1;
                diff.push(`LEVEL UP → ${this.rpgState.level}!`);
            }
        }

        // Gold
        const goldFound = parseNumber(text, [
            /(?:find|found|receive|earn|collect)\s+(\d+)\s+(?:gold|coins?|gp)/i,
            /(\d+)\s+(?:gold|coins?|gp)\s+(?:coins?)?(?:fall|drop|reward|earn)/i,
        ]);
        if (goldFound != null) {
            this.rpgState.gold += goldFound;
            diff.push(`+${goldFound}g`);
        }

        // Items
        const newItems = parseItems(text);
        for (const item of newItems) {
            if (!this.rpgState.inventory.includes(item)) {
                this.rpgState.inventory.push(item);
                diff.push(`Got: ${item}`);
            }
        }

        // Status effects
        const { add, remove } = parseStatusEffects(text);
        for (const s of add) {
            if (!this.rpgState.statusEffects.includes(s)) {
                this.rpgState.statusEffects.push(s);
                diff.push(`Status: ${s}`);
            }
        }
        this.rpgState.statusEffects = this.rpgState.statusEffects.filter(s => !remove.includes(s));

        // Party member damage/healing — match character names in text
        for (const [id, member] of Object.entries(this.rpgState.party)) {
            const name = member.name;
            const namePat = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            const partyDmg = parseNumber(text, [
                new RegExp(`${namePat}\\s+(?:takes?|receives?|suffers?)\\s+(\\d+)\\s+(?:damage|hp)`, 'i'),
                new RegExp(`(\\d+)\\s+(?:damage|hp)\\s+(?:to|dealt\\s+to)\\s+${namePat}`, 'i'),
            ]);
            if (partyDmg != null) {
                member.hp = Math.max(0, member.hp - partyDmg);
                diff.push(`${name} took ${partyDmg} dmg`);
            }
            const partyHeal = parseNumber(text, [
                new RegExp(`${namePat}\\s+(?:heals?|restores?|recovers?)\\s+(\\d+)\\s+(?:hp|health)`, 'i'),
                new RegExp(`heal\\s+${namePat}\\s+(?:for\\s+)?(\\d+)`, 'i'),
            ]);
            if (partyHeal != null) {
                member.hp = Math.min(member.maxHp, member.hp + partyHeal);
                diff.push(`${name} healed ${partyHeal} HP`);
            }
        }

        // Update combat log (keep last 8 entries)
        if (diff.length > 0) {
            this.rpgState.combatLog = [...this.rpgState.combatLog, ...diff].slice(-8);
        }

        const systemMessage = diff.length > 0 ? `[${diff.join(' · ')}]` : null;

        return {
            stageDirections: null,
            messageState: { ...this.rpgState },
            modifiedMessage: null,
            systemMessage,
            error: null,
            chatState: null,
        };
    }

    render(): ReactElement {
        // Panel open/close state lives here as a local React closure trick:
        // StageBase.render() is called by ReactRunner which re-renders when state changes,
        // so we use a module-level variable to persist open state across renders.
        return <RPGPanelWrapper rpgState={this.rpgState} />;
    }
}

function RPGPanelWrapper({ rpgState }: { rpgState: MessageStateType }) {
    const [isOpen, setIsOpen] = useState(true);
    return (
        <div style={{ width: '100vw', height: '100vh', position: 'relative', pointerEvents: 'none' }}>
            <div style={{ pointerEvents: 'auto' }}>
                <RPGPanel
                    state={rpgState}
                    isOpen={isOpen}
                    onToggle={() => setIsOpen(o => !o)}
                />
            </div>
        </div>
    );
}
