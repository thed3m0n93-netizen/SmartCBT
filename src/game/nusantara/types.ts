import type { ChessBoardState } from './chessEngine';
import type {
  BagStyle,
  EyeStyle,
  GlassesStyle,
  HairStyle,
  HeadAccessory,
  PlayerRole,
  ShoeStyle,
} from './schoolMap';

export type GameState = 'TITLE_MENU' | 'PLAYING';

export interface CharacterConfig {
  role: PlayerRole;
  hairStyle: HairStyle;
  hairColor: string;
  skinColor: string;
  eyeStyle: EyeStyle;
  glasses: GlassesStyle;
  headAccessory: HeadAccessory;
  bagStyle: BagStyle;
  shoeStyle: ShoeStyle;
  accentColor: string;
}

export interface ChatMessage {
  id: string;
  senderId?: string;
  sender?: string;
  role?: PlayerRole;
  text: string;
  system?: boolean;
  timestamp?: number;
  channel?: 'campus' | 'team';
  zone?: string;
}

export interface NearbyInteraction {
  type:
    | 'study'
    | 'quiz'
    | 'read'
    | 'buy_food'
    | 'sit'
    | 'salute'
    | 'basketball'
    | 'locker'
    | 'chess'
    | 'soccer_kick';
  label: string;
  tx?: number;
  ty?: number;
  tableId?: number;
}

export interface GameToast {
  id: number;
  text: string;
  tone: 'info' | 'ok' | 'warn';
}

export interface HudStats {
  xp: number;
  money: number;
  energy: number;
}

export interface LobbyInfo {
  room?: string;
  kind?: 'class' | 'staff' | string;
  label?: string;
  classId?: number | string | null;
}

export interface ChessSeatInfo {
  socketId: string;
  userId: string;
  name: string;
  isBot?: boolean;
  difficulty?: 'easy' | 'medium';
}

export interface ChessMatchResult {
  status: 'waiting' | 'playing' | 'finished';
  winnerColor?: 'w' | 'b' | 'draw' | null;
  winnerName?: string | null;
  reason?: string | null;
}

export interface ChessTableSnapshot {
  tableId: number;
  label: string;
  white: ChessSeatInfo | null;
  black: ChessSeatInfo | null;
  boardState: ChessBoardState;
  result: ChessMatchResult;
}

export interface ChessChallengeInvite {
  fromId: string;
  fromName: string;
  tableId: number;
  timestamp: number;
}

export type SoccerTeam = 'red' | 'blue' | 'spectate';

export interface SoccerBallSnapshot {
  wx: number;
  wy: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  lastTouchName?: string | null;
  lastTouchTeam?: 'red' | 'blue' | null;
}

export interface SoccerMatchSnapshot {
  ball: SoccerBallSnapshot;
  scoreRed: number;
  scoreBlue: number;
  timeLeft: number;
  phase: 'live' | 'goal_pause';
  goalBanner: string | null;
  teams: Record<string, 'red' | 'blue'>;
}

export const ROLE_LABELS: Record<PlayerRole, string> = {
  sma: 'Siswa SMA',
  smp: 'Siswa SMP',
  osis: 'OSIS',
  guru: 'Guru',
};

export const QUICK_EMOTES = [
  { key: '1', emoji: '👋', label: 'Sapa' },
  { key: '2', emoji: '😂', label: 'Tertawa' },
  { key: '3', emoji: '❤️', label: 'Suka' },
  { key: '4', emoji: '🔥', label: 'Semangat' },
  { key: '5', emoji: '⚽', label: 'Gol!' },
  { key: '6', emoji: '♟️', label: 'Skak!' },
];

export function getRankTitle(xp: number): string {
  if (xp >= 150) return 'Bintang Sekolah';
  if (xp >= 60) return 'Juara Kelas';
  if (xp >= 20) return 'Siswa Rajin';
  return 'Siswa Baru';
}
