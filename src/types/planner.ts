export type ZoneType = 'lawn' | 'obstacle' | 'tree';
export type ObstacleKind = 'house' | 'path';

export interface Point {
  x: number;
  y: number;
}

export interface RectShape {
  id: string;
  kind: 'rect';
  zoneType: ZoneType;
  obstacleKind?: ObstacleKind;
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PolygonShape {
  id: string;
  kind: 'polygon';
  zoneType: ZoneType;
  obstacleKind?: ObstacleKind;
  name: string;
  points: Point[];
  edgeCurves?: (Point | null)[];
}

export interface CircleShape {
  id: string;
  kind: 'circle';
  zoneType: ZoneType;
  obstacleKind?: ObstacleKind;
  name: string;
  cx: number;
  cy: number;
  radius: number;
}

export interface TreeShape {
  id: string;
  kind: 'tree';
  zoneType: 'tree';
  name: string;
  cx: number;
  cy: number;
  radius: number;
}

export type LawnShape = RectShape | PolygonShape | CircleShape | TreeShape;

export type DrawTool =
  | 'select'
  | 'rect'
  | 'polygon'
  | 'circle'
  | 'obstacle_rect'
  | 'obstacle_poly'
  | 'tree';

export interface SprinklerHead {
  id: string;
  x: number;
  y: number;
  radius: number;
  startAngle: number;
  endAngle: number;
  kind: 'rotary' | 'spray';
}

export interface SiteSummary {
  grossLawnArea: number;
  obstacleArea: number;
  netLawnArea: number;
  totalPerimeter: number;
  sprinklers: SprinklerHead[];
  zonesCount: number;
  flowRateM3h: number;
}

export interface FieldPreset {
  id: string;
  label: string;
  fieldWidth: number;
  fieldHeight: number;
  shapes: LawnShape[];
}
