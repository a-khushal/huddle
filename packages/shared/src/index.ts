export type UserStatus = "available" | "busy" | "away";

export interface Position {
  x: number;
  y: number;
}

export interface PlayerState {
  userId: string;
  name: string;
  avatar: string;
  position: Position;
  status: UserStatus;
}

export interface SpaceState {
  spaceId: string;
  players: Record<string, PlayerState>;
}

export interface ChatMessage {
  id: string;
  userId: string;
  name: string;
  message: string;
  createdAt: string;
}

export interface ServerToClientEvents {
  "space:state": (state: SpaceState) => void;
  "player:joined": (player: PlayerState) => void;
  "player:moved": (payload: { userId: string; position: Position }) => void;
  "player:left": (payload: { userId: string }) => void;
  "player:status": (payload: { userId: string; status: UserStatus }) => void;
  "chat:message": (message: ChatMessage) => void;
  error: (payload: { message: string }) => void;
}

export interface ClientToServerEvents {
  "space:join": (payload: {
    spaceId: string;
    user: Omit<PlayerState, "position"> & { position?: Position };
  }) => void;
  "player:move": (payload: { position: Position }) => void;
  "player:status": (payload: { status: UserStatus }) => void;
  "chat:send": (payload: { message: string }) => void;
}

export interface InterServerEvents {
  ping: () => void;
}

export interface SocketData {
  userId?: string;
  spaceId?: string;
}
