/** One player's intent for one step. Clients send this and never positions. */
export interface PlayerInput {
  /** -1 back or brake, 1 forward */
  forward: number;
  /** -1 left, 1 right */
  turn: number;
  /** Jump on foot, handbrake in a vehicle */
  space: boolean;
  sprint: boolean;
  /** Camera heading, clockwise from north, used for walking */
  yaw: number;
  /** True only on the step the key went down */
  interact: boolean;
  /** Take the passenger seat. Also one step only. */
  ride: boolean;
  recover: boolean;
}

export const IDLE: PlayerInput = { forward: 0, turn: 0, space: false, sprint: false, yaw: 0, interact: false, ride: false, recover: false };

export interface DriveInput {
  throttle: number;
  steer: number;
  handbrake: boolean;
}
