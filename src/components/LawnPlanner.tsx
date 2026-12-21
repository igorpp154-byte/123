import {
  ArrowLeft,
  Check,
  Circle as CircleIcon,
  Download,
  Droplets,
  Eraser,
  Expand,
  FileText,
  Grid3X3,
  Image as ImageIcon,
  Loader2,
  Maximize2,
  MousePointer2,
  Pencil,
  Pentagon,
  Play,
  Redo2,
  Ruler,
  Send,
  Shrink,
  SlidersHorizontal,
  Square,
  SquareSlash,
  Trash2,
  TreeDeciduous,
  Undo2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CircleShape,
  DrawTool,
  LawnShape,
  Point,
  PolygonShape,
  RectShape,
  SiteSummary,
  SprinklerHead,
  TreeShape,
  ZoneType,
} from '../types/planner';
import {
  buildTreeCanopyPath,
  distance,
  evalQuadraticBezier,
  FIELD_PRESETS,
  formatArea,
  formatMeters,
  getEffectiveLawnPerimeter,
  getOutwardNormal,
  getQuadraticControlPoint,
  getShapeOverlapArea,
  getVertexInteriorAngleDeg,
  isEdgeCurved,
  isHouseObstacle,
  pointInShape,
  polygonSignedArea,
  polygonToSampledPoints,
  polygonToSvgPath,
  quadraticArcLength,
  rectToPoints,
  roundTo,
  scalePolygonShape,
  shapeArea,
  shapeCenter,
  shapeEdges,
  shapePerimeter,
  shapeSupportsCurves,
  translateShape,
} from '../utils/geometry';
import {
  downloadBlob,
  generatePlanPdfBlob,
  generatePlanPngBlob,
  generatePlanSvgBlob,
  PlanExportFormat,
} from '../utils/planExport';

interface LawnPlannerProps {
  shapes: LawnShape[];
  onChangeShapes: (shapes: LawnShape[]) => void;
  fieldSize: { width: number; height: number };
  onChangeFieldSize: (size: { width: number; height: number }) => void;
  summary: SiteSummary;
  onAttachToQuote: () => void;
  onOpenTutorial: () => void;
  onRegisterExportPng?: (exporter: (() => Promise<Blob | null>) | null) => void;
}

type DragState =
  | {
      mode: 'move-shape';
      shapeId: string;
      startWorld: Point;
      origShape: LawnShape;
    }
  | {
      mode: 'resize-rect';
      shapeId: string;
      cornerIndex: number; // 0: NW, 1: NE, 2: SE, 3: SW
      anchor: Point;
    }
  | {
      mode: 'move-vertex';
      shapeId: string;
      vertexIndex: number;
    }
  | {
      mode: 'move-curve';
      shapeId: string;
      edgeIndex: number;
    }
  | {
      mode: 'resize-circle';
      shapeId: string;
    }
  | {
      mode: 'resize-tree';
      shapeId: string;
    }
  | {
      mode: 'draw-rect';
      zoneType: ZoneType;
      startWorld: Point;
      currentWorld: Point;
    }
  | {
      mode: 'draw-circle';
      centerWorld: Point;
      currentWorld: Point;
    }
  | {
      mode: 'draw-tree';
      centerWorld: Point;
      currentWorld: Point;
    }
  | {
      mode: 'pan';
      startScreen: Point;
      origPan: Point;
    };

function describeSprinklerSector(
  cx: number,
  cy: number,
  r: number,
  startDeg: number,
  endDeg: number
): string {
  const span = Math.abs(endDeg - startDeg);
  if (span >= 359) {
    return '';
  }
  const startRad = (startDeg * Math.PI) / 180;
  const endRad = (endDeg * Math.PI) / 180;
  const x1 = cx + r * Math.cos(startRad);
  const y1 = cy + r * Math.sin(startRad);
  const x2 = cx + r * Math.cos(endRad);
  const y2 = cy + r * Math.sin(endRad);
  const largeArc = span > 180 ? 1 : 0;
  return `M ${cx} ${cy} L ${x1} ${y1} A ${r} ${r} 0 ${largeArc} 1 ${x2} ${y2} Z`;
}

export function LawnPlanner({
  shapes,
  onChangeShapes,
  fieldSize,
  onChangeFieldSize,
  summary,
  onAttachToQuote,
  onOpenTutorial,
  onRegisterExportPng,
}: LawnPlannerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  const [canvasSize, setCanvasSize] = useState({ width: 860, height: 560 });
  const [tool, setTool] = useState<DrawTool>('select');
  const [selectedId, setSelectedId] = useState<string | null>(
    shapes[0]?.id ?? null
  );

  // History for Undo/Redo
  const [history, setHistory] = useState<LawnShape[][]>([shapes]);
  const [historyIdx, setHistoryIdx] = useState(0);

  // View & Drafting Options
  const [showDimensions, setShowDimensions] = useState(true);
  const [showAngles, setShowAngles] = useState(false);
  const [showSprinklers, setShowSprinklers] = useState(true);
  const [snapStep, setSnapStep] = useState<number>(0.5);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState<Point>({ x: 0, y: 0 });
  const [spacePressed, setSpacePressed] = useState(false);
  const [isExpanded, setIsExpanded] = useState(false);
  const [mobileInspectorOpen, setMobileInspectorOpen] = useState(false);
  const [isCoarsePointer, setIsCoarsePointer] = useState(false);
  const [exportingFormat, setExportingFormat] =
    useState<PlanExportFormat | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);

  // Active touch tracking for pinch-zoom and two-finger pan
  const activeTouchesRef = useRef<Map<number, Point>>(new Map());
  const pinchRef = useRef<{
    startDist: number;
    startMid: Point;
    startZoom: number;
    startPan: Point;
  } | null>(null);

  // Active polygon drawing state
  const [polyPoints, setPolyPoints] = useState<Point[]>([]);
  const [cursorWorld, setCursorWorld] = useState<Point | null>(null);
  const [dragState, setDragState] = useState<DragState | null>(null);
  const [hoveredEdgePoint, setHoveredEdgePoint] = useState<{
    shapeId: string;
    edgeIdx: number;
    worldPt: Point;
  } | null>(null);
  const [polygonScalePct, setPolygonScalePct] = useState<string>('100');
  const [treeScalePct, setTreeScalePct] = useState<string>('100');
  const [canvasRename, setCanvasRename] = useState<{
    shapeId: string;
    value: string;
    originalName: string;
  } | null>(null);
  const [listRename, setListRename] = useState<{
    shapeId: string;
    value: string;
    originalName: string;
  } | null>(null);
  const [inspectorNameDraft, setInspectorNameDraft] = useState<string>('');
  const [edgeLengthDrafts, setEdgeLengthDrafts] = useState<
    Record<number, string>
  >({});
  const [highlightedEdgeIdx, setHighlightedEdgeIdx] = useState<number | null>(
    null
  );
  const skipBlurCommitEdgeRef = useRef<number | null>(null);
  const inspectorNameOriginRef = useRef<{
    shapeId: string;
    name: string;
  } | null>(null);
  const latestShapesRef = useRef<LawnShape[]>(shapes);
  latestShapesRef.current = shapes;

  // Measure canvas container
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setCanvasSize({ width: rect.width, height: rect.height });
      }
    };
    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, [isExpanded]);

  // Detect touch-primary (coarse pointer) devices so desktop stays untouched
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(pointer: coarse)');
    const sync = () => setIsCoarsePointer(mq.matches);
    sync();
    mq.addEventListener?.('change', sync);
    return () => mq.removeEventListener?.('change', sync);
  }, []);

  // Lock page scroll when canvas is expanded fullscreen
  useEffect(() => {
    if (!isExpanded) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && polyPoints.length === 0) {
        const target = e.target as HTMLElement | null;
        if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) {
          return;
        }
        setIsExpanded(false);
        setMobileInspectorOpen(false);
      }
    };
    window.addEventListener('keydown', onEsc);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onEsc);
    };
  }, [isExpanded, polyPoints.length]);

  // Push shapes with history tracking
  const commitShapes = useCallback(
    (nextShapes: LawnShape[]) => {
      latestShapesRef.current = nextShapes;
      onChangeShapes(nextShapes);
      setHistory((prev) => {
        const sliced = prev.slice(0, historyIdx + 1);
        return [...sliced, nextShapes];
      });
      setHistoryIdx((idx) => idx + 1);
    },
    [historyIdx, onChangeShapes]
  );

  const handleUndo = useCallback(() => {
    if (historyIdx <= 0) return;
    const nextIdx = historyIdx - 1;
    setHistoryIdx(nextIdx);
    onChangeShapes(history[nextIdx]);
    setSelectedId(null);
  }, [history, historyIdx, onChangeShapes]);

  const handleRedo = useCallback(() => {
    if (historyIdx >= history.length - 1) return;
    const nextIdx = historyIdx + 1;
    setHistoryIdx(nextIdx);
    onChangeShapes(history[nextIdx]);
    setSelectedId(null);
  }, [history, historyIdx, onChangeShapes]);

  const MAX_FIELD_METERS = 100;
  const MIN_FIELD_METERS = 10;

  // Coordinate transform math
  const rulerOffset = 28;
  const paddingX = 48;
  const paddingY = 44;

  const basePxPerMeter = useMemo(() => {
    const availW = Math.max(200, canvasSize.width - rulerOffset - paddingX * 2);
    const availH = Math.max(200, canvasSize.height - rulerOffset - paddingY * 2);
    return Math.min(availW / fieldSize.width, availH / fieldSize.height);
  }, [canvasSize, fieldSize]);

  const pxPerMeter = basePxPerMeter * zoom;

  const origin = useMemo(() => {
    const totalFieldW = fieldSize.width * pxPerMeter;
    const totalFieldH = fieldSize.height * pxPerMeter;
    const ox =
      rulerOffset + (canvasSize.width - rulerOffset - totalFieldW) / 2 + pan.x;
    const oy =
      rulerOffset + (canvasSize.height - rulerOffset - totalFieldH) / 2 + pan.y;
    return { x: ox, y: oy };
  }, [canvasSize, fieldSize, pan, pxPerMeter]);

  const worldToScreen = useCallback(
    (pt: Point): Point => ({
      x: origin.x + pt.x * pxPerMeter,
      y: origin.y + pt.y * pxPerMeter,
    }),
    [origin, pxPerMeter]
  );

  const screenToWorldRaw = useCallback(
    (sx: number, sy: number): Point => ({
      x: (sx - origin.x) / pxPerMeter,
      y: (sy - origin.y) / pxPerMeter,
    }),
    [origin, pxPerMeter]
  );

  const snapValue = useCallback(
    (val: number): number => {
      if (snapStep <= 0) return roundTo(val, 2);
      return roundTo(Math.round(val / snapStep) * snapStep, 2);
    },
    [snapStep]
  );

  const snapPoint = useCallback(
    (pt: Point, allowExpand = false): Point => {
      const maxW = allowExpand ? MAX_FIELD_METERS : fieldSize.width;
      const maxH = allowExpand ? MAX_FIELD_METERS : fieldSize.height;
      return {
        x: Math.max(0, Math.min(maxW, snapValue(pt.x))),
        y: Math.max(0, Math.min(maxH, snapValue(pt.y))),
      };
    },
    [fieldSize.height, fieldSize.width, snapValue]
  );

  const expandFieldToPoint = useCallback(
    (pt: Point) => {
      const targetW =
        pt.x > fieldSize.width - 0.5 && fieldSize.width < MAX_FIELD_METERS
          ? Math.min(MAX_FIELD_METERS, Math.ceil((pt.x + 2) / 5) * 5)
          : fieldSize.width;
      const targetH =
        pt.y > fieldSize.height - 0.5 && fieldSize.height < MAX_FIELD_METERS
          ? Math.min(MAX_FIELD_METERS, Math.ceil((pt.y + 2) / 5) * 5)
          : fieldSize.height;

      if (targetW !== fieldSize.width || targetH !== fieldSize.height) {
        onChangeFieldSize({ width: targetW, height: targetH });
      }
    },
    [fieldSize.height, fieldSize.width, onChangeFieldSize]
  );

  const getLocalScreenPoint = (e: React.PointerEvent<SVGSVGElement>): Point => {
    const rect = e.currentTarget.getBoundingClientRect();
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
    };
  };

  const closeActivePolygon = useCallback(() => {
    if (polyPoints.length < 3) {
      setPolyPoints([]);
      return;
    }
    const zoneType: ZoneType =
      tool === 'obstacle_poly' ? 'obstacle' : 'lawn';
    const isPath = tool === 'obstacle_poly';
    const count = shapes.filter((s) =>
      isPath
        ? s.zoneType === 'obstacle' && !isHouseObstacle(s)
        : s.zoneType === 'lawn'
    ).length + 1;
    const newShape: PolygonShape = {
      id: `shape-${Date.now()}`,
      kind: 'polygon',
      zoneType,
      ...(isPath ? { obstacleKind: 'path' as const } : {}),
      name: isPath ? `Дорожка ${count}` : `Газон ${count}`,
      points: polyPoints,
    };
    const next = [...shapes, newShape];
    commitShapes(next);
    setSelectedId(newShape.id);
    setPolyPoints([]);
    setTool('select');
  }, [commitShapes, polyPoints, shapes, tool]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')
      ) {
        return;
      }

      if (e.code === 'Space') {
        e.preventDefault();
        setSpacePressed(true);
      } else if (e.key === 'Escape') {
        setPolyPoints([]);
        setDragState(null);
        setTool('select');
      } else if (e.key === 'Enter' && polyPoints.length >= 3) {
        e.preventDefault();
        closeActivePolygon();
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) {
          handleRedo();
        } else {
          handleUndo();
        }
      } else if (
        e.key === 'F2' &&
        selectedId &&
        polyPoints.length === 0
      ) {
        const current = shapes.find((s) => s.id === selectedId);
        if (current) {
          e.preventDefault();
          setTool('select');
          setCanvasRename({
            shapeId: current.id,
            value: current.name,
            originalName: current.name,
          });
        }
      } else if (
        (e.key === 'Delete' || e.key === 'Backspace') &&
        selectedId &&
        polyPoints.length === 0
      ) {
        e.preventDefault();
        const next = shapes.filter((s) => s.id !== selectedId);
        commitShapes(next);
        setSelectedId(null);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        setSpacePressed(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [
    closeActivePolygon,
    commitShapes,
    handleRedo,
    handleUndo,
    polyPoints.length,
    selectedId,
    shapes,
  ]);

  const obstacleShapes = useMemo(
    () => shapes.filter((s) => s.zoneType === 'obstacle'),
    [shapes]
  );

  const shapeAreaDetails = useMemo(() => {
    const map = new Map<string, { gross: number; overlap: number; net: number }>();
    for (const s of shapes) {
      const gross = shapeArea(s);
      const overlap =
        s.zoneType === 'lawn' ? getShapeOverlapArea(s, obstacleShapes) : 0;
      map.set(s.id, {
        gross,
        overlap,
        net: Math.max(0, gross - overlap),
      });
    }
    return map;
  }, [obstacleShapes, shapes]);

  const selectedShape = useMemo(
    () => shapes.find((s) => s.id === selectedId) ?? null,
    [selectedId, shapes]
  );

  // Sync polygon/tree scale, edge drafts & name draft when selection or committed history changes
  useEffect(() => {
    setPolygonScalePct('100');
    setTreeScalePct('100');
    setEdgeLengthDrafts({});
    setHighlightedEdgeIdx(null);
    const current =
      latestShapesRef.current.find((s) => s.id === selectedId) ?? null;
    if (current) {
      setInspectorNameDraft(current.name);
      inspectorNameOriginRef.current = {
        shapeId: current.id,
        name: current.name,
      };
    } else {
      setInspectorNameDraft('');
      inspectorNameOriginRef.current = null;
    }
  }, [selectedId, historyIdx]);

  // Apply orthogonal guide when drawing polygon near 0/90 deg
  const getGuidedPolygonCursor = useCallback(
    (rawSnapped: Point): Point => {
      if (polyPoints.length === 0) return rawSnapped;
      const last = polyPoints[polyPoints.length - 1];
      const dx = rawSnapped.x - last.x;
      const dy = rawSnapped.y - last.y;
      const len = Math.hypot(dx, dy);
      if (len < 0.2) return rawSnapped;
      const angle = Math.abs((Math.atan2(dy, dx) * 180) / Math.PI);
      // Snap within 4 degrees of horizontal or vertical
      if (angle < 4 || angle > 176) {
        return { x: rawSnapped.x, y: last.y };
      }
      if (Math.abs(angle - 90) < 4) {
        return { x: last.x, y: rawSnapped.y };
      }
      return rawSnapped;
    },
    [polyPoints]
  );

  // Pointer Down on SVG Canvas
  const handleCanvasPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    const screenPt = getLocalScreenPoint(e);

    // Track touch pointers for pinch-to-zoom & two-finger pan
    if (e.pointerType === 'touch') {
      activeTouchesRef.current.set(e.pointerId, screenPt);
      if (activeTouchesRef.current.size === 2) {
        const pts = Array.from(activeTouchesRef.current.values());
        const startDist = Math.max(10, distance(pts[0], pts[1]));
        const startMid = {
          x: (pts[0].x + pts[1].x) / 2,
          y: (pts[0].y + pts[1].y) / 2,
        };
        // Cancel any single-finger drag cleanly (revert move if it started)
        if (dragState?.mode === 'move-shape') {
          onChangeShapes(
            latestShapesRef.current.map((s) =>
              s.id === dragState.shapeId ? dragState.origShape : s
            )
          );
        }
        setDragState(null);
        pinchRef.current = {
          startDist,
          startMid,
          startZoom: zoom,
          startPan: pan,
        };
        return;
      }
      if (activeTouchesRef.current.size > 2) return;
    }

    // Middle click or Space+click initiates pan
    if (e.button === 1 || spacePressed) {
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      setDragState({
        mode: 'pan',
        startScreen: screenPt,
        origPan: pan,
      });
      return;
    }

    if (e.button !== 0) return;
    const rawWorld = screenToWorldRaw(screenPt.x, screenPt.y);
    const isDrawingTool = tool !== 'select';
    const snapped = snapPoint(rawWorld, isDrawingTool);
    if (isDrawingTool) {
      expandFieldToPoint(snapped);
    }

    if (tool === 'rect' || tool === 'obstacle_rect') {
      e.currentTarget.setPointerCapture(e.pointerId);
      setDragState({
        mode: 'draw-rect',
        zoneType: tool === 'obstacle_rect' ? 'obstacle' : 'lawn',
        startWorld: snapped,
        currentWorld: snapped,
      });
      return;
    }

    if (tool === 'circle') {
      e.currentTarget.setPointerCapture(e.pointerId);
      setDragState({
        mode: 'draw-circle',
        centerWorld: snapped,
        currentWorld: snapped,
      });
      return;
    }

    if (tool === 'tree') {
      e.currentTarget.setPointerCapture(e.pointerId);
      setDragState({
        mode: 'draw-tree',
        centerWorld: snapped,
        currentWorld: snapped,
      });
      return;
    }

    if (tool === 'polygon' || tool === 'obstacle_poly') {
      // Check if clicking/tapping near first point to close polygon
      if (polyPoints.length >= 3) {
        const firstScreen = worldToScreen(polyPoints[0]);
        const closeRadius = e.pointerType === 'touch' ? 28 : 14;
        if (distance(screenPt, firstScreen) < closeRadius) {
          closeActivePolygon();
          return;
        }
      }
      const guided = getGuidedPolygonCursor(snapped);
      // Avoid duplicate zero-length vertex
      if (
        polyPoints.length > 0 &&
        distance(polyPoints[polyPoints.length - 1], guided) < 0.15
      ) {
        return;
      }
      setPolyPoints((prev) => [...prev, guided]);
      return;
    }

    // Select mode: hit test shapes top-to-bottom matching visual z-order (lawns -> obstacles -> trees)
    if (tool === 'select') {
      const rank: Record<ZoneType, number> = { lawn: 0, obstacle: 1, tree: 2 };
      const visualOrder = [...shapes].sort(
        (a, b) => rank[a.zoneType] - rank[b.zoneType]
      );
      let hit: LawnShape | null = null;
      for (let i = visualOrder.length - 1; i >= 0; i--) {
        if (pointInShape(rawWorld, visualOrder[i])) {
          hit = visualOrder[i];
          break;
        }
      }
      if (hit) {
        setSelectedId(hit.id);
        e.currentTarget.setPointerCapture(e.pointerId);
        setDragState({
          mode: 'move-shape',
          shapeId: hit.id,
          startWorld: rawWorld,
          origShape: hit,
        });
      } else {
        setSelectedId(null);
        // On touch devices, dragging empty canvas smoothly pans the view
        if (e.pointerType === 'touch') {
          e.currentTarget.setPointerCapture(e.pointerId);
          setDragState({
            mode: 'pan',
            startScreen: screenPt,
            origPan: pan,
          });
        }
      }
    }
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const screenPt = getLocalScreenPoint(e);

    if (e.pointerType === 'touch' && activeTouchesRef.current.has(e.pointerId)) {
      activeTouchesRef.current.set(e.pointerId, screenPt);
      if (activeTouchesRef.current.size >= 2 && pinchRef.current) {
        const pts = Array.from(activeTouchesRef.current.values());
        const dist = Math.max(10, distance(pts[0], pts[1]));
        const mid = {
          x: (pts[0].x + pts[1].x) / 2,
          y: (pts[0].y + pts[1].y) / 2,
        };
        const scaleRatio = dist / pinchRef.current.startDist;
        const nextZoom = Math.max(
          0.5,
          Math.min(5.0, roundTo(pinchRef.current.startZoom * scaleRatio, 2))
        );
        setZoom(nextZoom);
        setPan({
          x: pinchRef.current.startPan.x + (mid.x - pinchRef.current.startMid.x),
          y: pinchRef.current.startPan.y + (mid.y - pinchRef.current.startMid.y),
        });
        return;
      }
    }

    const rawWorld = screenToWorldRaw(screenPt.x, screenPt.y);
    const canExpand =
      tool !== 'select' ||
      dragState?.mode === 'resize-rect' ||
      dragState?.mode === 'move-vertex' ||
      dragState?.mode === 'move-curve' ||
      dragState?.mode === 'resize-circle' ||
      dragState?.mode === 'resize-tree';
    const snapped = snapPoint(rawWorld, canExpand);

    if (
      dragState?.mode === 'draw-rect' ||
      dragState?.mode === 'draw-circle' ||
      dragState?.mode === 'draw-tree' ||
      dragState?.mode === 'resize-rect' ||
      dragState?.mode === 'move-vertex' ||
      dragState?.mode === 'move-curve' ||
      dragState?.mode === 'resize-circle' ||
      dragState?.mode === 'resize-tree' ||
      ((tool === 'polygon' || tool === 'obstacle_poly') && polyPoints.length > 0)
    ) {
      expandFieldToPoint(snapped);
    }

    if (tool === 'polygon' || tool === 'obstacle_poly') {
      setCursorWorld(getGuidedPolygonCursor(snapped));
    } else {
      setCursorWorld(snapped);
    }

    if (!dragState) return;

    if (dragState.mode === 'pan') {
      setPan({
        x: dragState.origPan.x + (screenPt.x - dragState.startScreen.x),
        y: dragState.origPan.y + (screenPt.y - dragState.startScreen.y),
      });
      return;
    }

    if (dragState.mode === 'draw-rect') {
      setDragState({ ...dragState, currentWorld: snapped });
      return;
    }

    if (dragState.mode === 'draw-circle' || dragState.mode === 'draw-tree') {
      setDragState({ ...dragState, currentWorld: snapped });
      return;
    }

    if (dragState.mode === 'move-shape') {
      const dx = snapValue(rawWorld.x - dragState.startWorld.x);
      const dy = snapValue(rawWorld.y - dragState.startWorld.y);
      const moved = translateShape(dragState.origShape, dx, dy);
      onChangeShapes(
        shapes.map((s) => (s.id === dragState.shapeId ? moved : s))
      );
      return;
    }

    if (dragState.mode === 'resize-rect') {
      const x1 = Math.min(dragState.anchor.x, snapped.x);
      const y1 = Math.min(dragState.anchor.y, snapped.y);
      const x2 = Math.max(dragState.anchor.x, snapped.x);
      const y2 = Math.max(dragState.anchor.y, snapped.y);
      const width = Math.max(0.5, roundTo(x2 - x1, 2));
      const height = Math.max(0.5, roundTo(y2 - y1, 2));
      onChangeShapes(
        shapes.map((s) =>
          s.id === dragState.shapeId && s.kind === 'rect'
            ? { ...s, x: roundTo(x1, 2), y: roundTo(y1, 2), width, height }
            : s
        )
      );
      return;
    }

    if (dragState.mode === 'move-vertex') {
      onChangeShapes(
        shapes.map((s) => {
          if (s.id !== dragState.shapeId || s.kind !== 'polygon') return s;
          const nextPts = s.points.map((p, idx) =>
            idx === dragState.vertexIndex ? snapped : p
          );
          return { ...s, points: nextPts };
        })
      );
      return;
    }

    if (dragState.mode === 'move-curve') {
      onChangeShapes(
        shapes.map((s) => {
          if (s.id !== dragState.shapeId || s.kind !== 'polygon') return s;
          const curves = s.points.map((_, idx) => s.edgeCurves?.[idx] ?? null);
          curves[dragState.edgeIndex] = snapped;
          return { ...s, edgeCurves: curves };
        })
      );
      return;
    }

    if (dragState.mode === 'resize-circle') {
      onChangeShapes(
        shapes.map((s) => {
          if (s.id !== dragState.shapeId || s.kind !== 'circle') return s;
          const newR = Math.max(
            0.5,
            snapValue(distance({ x: s.cx, y: s.cy }, rawWorld))
          );
          return { ...s, radius: roundTo(newR, 2) };
        })
      );
      return;
    }

    if (dragState.mode === 'resize-tree') {
      onChangeShapes(
        shapes.map((s) => {
          if (s.id !== dragState.shapeId || s.kind !== 'tree') return s;
          const newR = Math.max(
            0.5,
            Math.min(
              MAX_FIELD_METERS / 2,
              snapValue(distance({ x: s.cx, y: s.cy }, rawWorld))
            )
          );
          return { ...s, radius: roundTo(newR, 2) };
        })
      );
    }
  };

  const handleCanvasPointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.pointerType === 'touch') {
      activeTouchesRef.current.delete(e.pointerId);
      if (activeTouchesRef.current.size < 2) {
        pinchRef.current = null;
      }
    }
    if (!dragState) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }

    if (dragState.mode === 'draw-rect') {
      const x = Math.min(dragState.startWorld.x, dragState.currentWorld.x);
      const y = Math.min(dragState.startWorld.y, dragState.currentWorld.y);
      const w = roundTo(
        Math.abs(dragState.currentWorld.x - dragState.startWorld.x),
        2
      );
      const h = roundTo(
        Math.abs(dragState.currentWorld.y - dragState.startWorld.y),
        2
      );
      if (w >= 0.5 && h >= 0.5) {
        const isHouse = dragState.zoneType === 'obstacle';
        const count = shapes.filter((s) =>
          isHouse ? isHouseObstacle(s) : s.zoneType === 'lawn'
        ).length + 1;
        const newRect: RectShape = {
          id: `shape-${Date.now()}`,
          kind: 'rect',
          zoneType: dragState.zoneType,
          ...(isHouse ? { obstacleKind: 'house' as const } : {}),
          name: isHouse ? `Дом ${count}` : `Газон ${count}`,
          x: roundTo(x, 2),
          y: roundTo(y, 2),
          width: w,
          height: h,
        };
        commitShapes([...shapes, newRect]);
        setSelectedId(newRect.id);
        setTool('select');
      }
    } else if (dragState.mode === 'draw-circle') {
      const r = roundTo(
        distance(dragState.centerWorld, dragState.currentWorld),
        2
      );
      if (r >= 0.5) {
        const count = shapes.filter((s) => s.zoneType === 'lawn').length + 1;
        const newCircle: CircleShape = {
          id: `shape-${Date.now()}`,
          kind: 'circle',
          zoneType: 'lawn',
          name: `Круглый газон ${count}`,
          cx: dragState.centerWorld.x,
          cy: dragState.centerWorld.y,
          radius: r,
        };
        commitShapes([...shapes, newCircle]);
        setSelectedId(newCircle.id);
        setTool('select');
      }
    } else if (dragState.mode === 'draw-tree') {
      const draggedR = roundTo(
        distance(dragState.centerWorld, dragState.currentWorld),
        2
      );
      const r =
        draggedR < 0.35
          ? 2
          : Math.max(0.5, Math.min(MAX_FIELD_METERS / 2, draggedR));
      const count = shapes.filter((s) => s.kind === 'tree').length + 1;
      const newTree: TreeShape = {
        id: `shape-${Date.now()}`,
        kind: 'tree',
        zoneType: 'tree',
        name: `Дерево ${count}`,
        cx: dragState.centerWorld.x,
        cy: dragState.centerWorld.y,
        radius: r,
      };
      commitShapes([...shapes, newTree]);
      setSelectedId(newTree.id);
      setTool('select');
    } else if (dragState.mode === 'move-shape') {
      const currentShape = latestShapesRef.current.find(
        (s) => s.id === dragState.shapeId
      );
      if (
        currentShape &&
        JSON.stringify(currentShape) !== JSON.stringify(dragState.origShape)
      ) {
        commitShapes(latestShapesRef.current);
      }
    } else if (
      dragState.mode === 'resize-rect' ||
      dragState.mode === 'move-vertex' ||
      dragState.mode === 'move-curve' ||
      dragState.mode === 'resize-circle' ||
      dragState.mode === 'resize-tree'
    ) {
      commitShapes(latestShapesRef.current);
    }

    setDragState(null);
  };

  const handleCanvasPointerCancel = (
    e: React.PointerEvent<SVGSVGElement>
  ) => {
    if (e.pointerType === 'touch') {
      activeTouchesRef.current.delete(e.pointerId);
      if (activeTouchesRef.current.size < 2) {
        pinchRef.current = null;
      }
    }
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    setDragState(null);
  };

  // Wheel zoom
  const handleWheel = (e: React.WheelEvent<SVGSVGElement>) => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.12 : 0.89;
    setZoom((z) => Math.max(0.5, Math.min(5.0, roundTo(z * factor, 2))));
  };

  const handleLoadPreset = (presetId: string) => {
    const preset = FIELD_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    onChangeFieldSize({ width: preset.fieldWidth, height: preset.fieldHeight });
    if (preset.fieldWidth >= 60 && snapStep < 1) {
      setSnapStep(1);
    } else if (preset.fieldWidth < 40 && snapStep > 1) {
      setSnapStep(0.5);
    }
    const cloned = JSON.parse(JSON.stringify(preset.shapes)) as LawnShape[];
    commitShapes(cloned);
    setSelectedId(cloned[0]?.id ?? null);
    setPolyPoints([]);
    setTool('select');
    setZoom(1);
    setPan({ x: 0, y: 0 });
  };

  const handleClearAll = () => {
    commitShapes([]);
    setSelectedId(null);
    setPolyPoints([]);
  };

  const handleDeleteSelected = () => {
    if (!selectedId) return;
    commitShapes(shapes.filter((s) => s.id !== selectedId));
    setSelectedId(null);
  };

  const projectOnEdge = (pt: Point, a: Point, b: Point): Point => {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lenSq = dx * dx + dy * dy;
    if (lenSq < 1e-6) return { x: roundTo(a.x, 2), y: roundTo(a.y, 2) };
    const t = Math.max(
      0.04,
      Math.min(0.96, ((pt.x - a.x) * dx + (pt.y - a.y) * dy) / lenSq)
    );
    return {
      x: roundTo(a.x + t * dx, 2),
      y: roundTo(a.y + t * dy, 2),
    };
  };

  const handleInsertVertexOnEdge = (
    shapeId: string,
    afterIdx: number,
    customPoint?: Point,
    startDrag = false,
    pointerId?: number
  ) => {
    const next = latestShapesRef.current.map((s): LawnShape => {
      if (s.id !== shapeId || s.kind === 'circle' || s.kind === 'tree') return s;
      const basePts = s.kind === 'rect' ? rectToPoints(s) : s.points;
      const baseCurves: (Point | null)[] =
        s.kind === 'polygon'
          ? basePts.map((_, idx) => s.edgeCurves?.[idx] ?? null)
          : basePts.map(() => null);
      const p1 = basePts[afterIdx];
      const p2 = basePts[(afterIdx + 1) % basePts.length];
      const existingMid = baseCurves[afterIdx];

      let inserted: Point;
      let leftCurve: Point | null = null;
      let rightCurve: Point | null = null;

      if (isEdgeCurved(p1, existingMid, p2)) {
        const ctrl = getQuadraticControlPoint(p1, existingMid, p2);
        const midPt = evalQuadraticBezier(p1, ctrl, p2, 0.5);
        inserted = customPoint ?? {
          x: roundTo(midPt.x, 2),
          y: roundTo(midPt.y, 2),
        };
        if (!customPoint) {
          const c1 = { x: (p1.x + ctrl.x) / 2, y: (p1.y + ctrl.y) / 2 };
          const c2 = { x: (ctrl.x + p2.x) / 2, y: (ctrl.y + p2.y) / 2 };
          leftCurve = {
            x: roundTo(0.25 * p1.x + 0.5 * c1.x + 0.25 * inserted.x, 2),
            y: roundTo(0.25 * p1.y + 0.5 * c1.y + 0.25 * inserted.y, 2),
          };
          rightCurve = {
            x: roundTo(0.25 * inserted.x + 0.5 * c2.x + 0.25 * p2.x, 2),
            y: roundTo(0.25 * inserted.y + 0.5 * c2.y + 0.25 * p2.y, 2),
          };
        }
      } else {
        inserted = customPoint ?? {
          x: snapValue((p1.x + p2.x) / 2),
          y: snapValue((p1.y + p2.y) / 2),
        };
      }

      const pts = [...basePts];
      pts.splice(afterIdx + 1, 0, inserted);
      const nextCurves = [...baseCurves];
      nextCurves.splice(afterIdx, 1, leftCurve, rightCurve);

      return {
        id: s.id,
        kind: 'polygon',
        zoneType: s.zoneType,
        ...(s.obstacleKind ? { obstacleKind: s.obstacleKind } : {}),
        name: s.name,
        points: pts,
        edgeCurves: nextCurves,
      };
    });

    setHoveredEdgePoint(null);

    if (startDrag) {
      latestShapesRef.current = next;
      onChangeShapes(next);
      if (pointerId !== undefined) {
        svgRef.current?.setPointerCapture(pointerId);
      }
      setDragState({
        mode: 'move-vertex',
        shapeId,
        vertexIndex: afterIdx + 1,
      });
    } else {
      commitShapes(next);
    }
  };

  const handleStartEdgeCurve = (
    shapeId: string,
    edgeIdx: number,
    initialWorldPt: Point,
    pointerId?: number
  ) => {
    const targetShape = latestShapesRef.current.find((s) => s.id === shapeId);
    if (
      !targetShape ||
      targetShape.kind === 'circle' ||
      targetShape.kind === 'tree' ||
      !shapeSupportsCurves(targetShape)
    ) {
      return;
    }
    const next = latestShapesRef.current.map((s): LawnShape => {
      if (
        s.id !== shapeId ||
        s.kind === 'circle' ||
        s.kind === 'tree' ||
        !shapeSupportsCurves(s)
      ) {
        return s;
      }
      const basePts = s.kind === 'rect' ? rectToPoints(s) : s.points;
      const baseCurves: (Point | null)[] =
        s.kind === 'polygon'
          ? basePts.map((_, idx) => s.edgeCurves?.[idx] ?? null)
          : basePts.map(() => null);
      if (!baseCurves[edgeIdx]) {
        baseCurves[edgeIdx] = {
          x: roundTo(initialWorldPt.x, 2),
          y: roundTo(initialWorldPt.y, 2),
        };
      }
      return {
        id: s.id,
        kind: 'polygon',
        zoneType: s.zoneType,
        ...(s.obstacleKind ? { obstacleKind: s.obstacleKind } : {}),
        name: s.name,
        points: basePts,
        edgeCurves: baseCurves,
      };
    });

    setHoveredEdgePoint(null);
    latestShapesRef.current = next;
    onChangeShapes(next);
    if (pointerId !== undefined) {
      svgRef.current?.setPointerCapture(pointerId);
    }
    setDragState({
      mode: 'move-curve',
      shapeId,
      edgeIndex: edgeIdx,
    });
  };

  const handleClearEdgeCurve = (shapeId: string, edgeIdx: number) => {
    const next = latestShapesRef.current.map((s): LawnShape => {
      if (s.id !== shapeId || s.kind !== 'polygon') return s;
      const curves = s.points.map((_, idx) => s.edgeCurves?.[idx] ?? null);
      curves[edgeIdx] = null;
      return { ...s, edgeCurves: curves };
    });
    commitShapes(next);
  };

  const handleToggleEdgeCurve = (shapeId: string, edgeIdx: number) => {
    const next = latestShapesRef.current.map((s): LawnShape => {
      if (s.id !== shapeId || s.kind !== 'polygon' || !shapeSupportsCurves(s)) return s;
      const curves = s.points.map((_, idx) => s.edgeCurves?.[idx] ?? null);
      if (curves[edgeIdx]) {
        curves[edgeIdx] = null;
      } else {
        const p1 = s.points[edgeIdx];
        const p2 = s.points[(edgeIdx + 1) % s.points.length];
        const signed = polygonSignedArea(polygonToSampledPoints(s));
        const normal = getOutwardNormal(p1, p2, signed);
        const bulge = Math.min(2.0, Math.max(0.6, distance(p1, p2) * 0.18));
        curves[edgeIdx] = {
          x: roundTo((p1.x + p2.x) / 2 + normal.x * bulge, 2),
          y: roundTo((p1.y + p2.y) / 2 + normal.y * bulge, 2),
        };
      }
      return { ...s, edgeCurves: curves };
    });
    commitShapes(next);
  };

  const handleSetEdgeLength = (
    shapeId: string,
    edgeIdx: number,
    desiredMeters: number
  ) => {
    const clampedLen = Math.max(0.2, Math.min(MAX_FIELD_METERS, desiredMeters));
    let expandTarget: Point | null = null;

    const next = latestShapesRef.current.map((s): LawnShape => {
      if (s.id !== shapeId || s.kind !== 'polygon' || s.points.length < 3) {
        return s;
      }
      const n = s.points.length;
      const nextIdx = (edgeIdx + 1) % n;
      const p1 = s.points[edgeIdx];
      const p2 = s.points[nextIdx];
      const pts = s.points.map((p) => ({ ...p }));
      const curves: (Point | null)[] = s.points.map(
        (_, idx) => (s.edgeCurves?.[idx] ? { ...s.edgeCurves[idx]! } : null)
      );
      const curveMid = curves[edgeIdx];

      if (isEdgeCurved(p1, curveMid, p2)) {
        const currArc = quadraticArcLength(p1, curveMid, p2);
        const scale = currArc > 1e-6 ? clampedLen / currArc : 1;
        pts[nextIdx] = {
          x: roundTo(p1.x + (p2.x - p1.x) * scale, 2),
          y: roundTo(p1.y + (p2.y - p1.y) * scale, 2),
        };
        curves[edgeIdx] = {
          x: roundTo(p1.x + (curveMid.x - p1.x) * scale, 2),
          y: roundTo(p1.y + (curveMid.y - p1.y) * scale, 2),
        };
      } else {
        const currLen = distance(p1, p2);
        const ux = currLen > 1e-6 ? (p2.x - p1.x) / currLen : 1;
        const uy = currLen > 1e-6 ? (p2.y - p1.y) / currLen : 0;
        pts[nextIdx] = {
          x: roundTo(p1.x + ux * clampedLen, 2),
          y: roundTo(p1.y + uy * clampedLen, 2),
        };
      }

      // Shift polygon into positive quadrant if extending an edge crossed 0
      let minX = Infinity;
      let minY = Infinity;
      for (const p of pts) {
        minX = Math.min(minX, p.x);
        minY = Math.min(minY, p.y);
      }
      for (const c of curves) {
        if (!c) continue;
        minX = Math.min(minX, c.x);
        minY = Math.min(minY, c.y);
      }
      const shiftX = minX < 0 ? roundTo(-minX, 2) : 0;
      const shiftY = minY < 0 ? roundTo(-minY, 2) : 0;
      const finalPts =
        shiftX > 0 || shiftY > 0
          ? pts.map((p) => ({
              x: roundTo(Math.min(MAX_FIELD_METERS, p.x + shiftX), 2),
              y: roundTo(Math.min(MAX_FIELD_METERS, p.y + shiftY), 2),
            }))
          : pts.map((p) => ({
              x: Math.min(MAX_FIELD_METERS, p.x),
              y: Math.min(MAX_FIELD_METERS, p.y),
            }));
      const finalCurves = curves.map((c) =>
        c
          ? {
              x: roundTo(
                Math.min(MAX_FIELD_METERS, Math.max(0, c.x + shiftX)),
                2
              ),
              y: roundTo(
                Math.min(MAX_FIELD_METERS, Math.max(0, c.y + shiftY)),
                2
              ),
            }
          : null
      );

      let maxX = 0;
      let maxY = 0;
      for (const p of finalPts) {
        maxX = Math.max(maxX, p.x);
        maxY = Math.max(maxY, p.y);
      }
      for (const c of finalCurves) {
        if (!c) continue;
        maxX = Math.max(maxX, c.x);
        maxY = Math.max(maxY, c.y);
      }
      expandTarget = { x: maxX, y: maxY };

      return {
        ...s,
        points: finalPts,
        edgeCurves: finalCurves,
      };
    });

    if (expandTarget) {
      expandFieldToPoint(expandTarget);
    }
    commitShapes(next);
  };

  const handleConvertRectToPolygon = (shapeId: string) => {
    const next = latestShapesRef.current.map((s): LawnShape => {
      if (s.id !== shapeId || s.kind !== 'rect') return s;
      const pts = rectToPoints(s);
      return {
        id: s.id,
        kind: 'polygon',
        zoneType: s.zoneType,
        ...(s.obstacleKind ? { obstacleKind: s.obstacleKind } : {}),
        name: s.name,
        points: pts,
        edgeCurves: pts.map(() => null),
      };
    });
    commitShapes(next);
  };

  const handleRemovePolygonVertex = (shapeId: string, vertexIdx: number) => {
    const next = shapes.map((s) => {
      if (s.id !== shapeId || s.kind !== 'polygon' || s.points.length <= 3) {
        return s;
      }
      const nextPts = s.points.filter((_, idx) => idx !== vertexIdx);
      const prevEdgeIdx = (vertexIdx - 1 + s.points.length) % s.points.length;
      const nextCurves = s.points
        .map((_, idx) => (idx === prevEdgeIdx ? null : (s.edgeCurves?.[idx] ?? null)))
        .filter((_, idx) => idx !== vertexIdx);
      return {
        ...s,
        points: nextPts,
        edgeCurves: nextCurves,
      };
    });
    commitShapes(next);
  };

  // Update selected shape via Inspector inputs
  const updateSelectedShape = (updater: (s: LawnShape) => LawnShape) => {
    if (!selectedId) return;
    const next = shapes.map((s) => (s.id === selectedId ? updater(s) : s));
    commitShapes(next);
  };

  const previewShapeName = useCallback(
    (shapeId: string, nextName: string) => {
      const next = latestShapesRef.current.map((s) =>
        s.id === shapeId ? { ...s, name: nextName } : s
      );
      latestShapesRef.current = next;
      onChangeShapes(next);
    },
    [onChangeShapes]
  );

  const commitShapeName = useCallback(
    (shapeId: string, rawName: string, originalName: string) => {
      const finalName = rawName.trim() || originalName;
      const next = latestShapesRef.current.map((s) =>
        s.id === shapeId ? { ...s, name: finalName } : s
      );
      if (finalName !== originalName) {
        commitShapes(next);
      } else {
        latestShapesRef.current = next;
        onChangeShapes(next);
      }
      return finalName;
    },
    [commitShapes, onChangeShapes]
  );

  const startCanvasRename = useCallback((shape: LawnShape) => {
    setSelectedId(shape.id);
    setTool('select');
    setCanvasRename({
      shapeId: shape.id,
      value: shape.name,
      originalName: shape.name,
    });
  }, []);

  // Download blueprint in PNG, PDF, or SVG format
  const handleExportPlan = async (format: PlanExportFormat) => {
    const svgEl = svgRef.current;
    if (!svgEl || exportingFormat) return;
    setExportError(null);
    setExportingFormat(format);

    const baseName = `plan-gazona-${summary.netLawnArea}m2`;
    try {
      if (format === 'svg') {
        const blob = generatePlanSvgBlob(
          svgEl,
          canvasSize.width,
          canvasSize.height
        );
        downloadBlob(blob, `${baseName}.svg`);
        return;
      }

      const exportOptions = {
        svgEl,
        canvasWidth: canvasSize.width,
        canvasHeight: canvasSize.height,
        fieldSize,
        summary,
      };

      const blob =
        format === 'pdf'
          ? await generatePlanPdfBlob(exportOptions)
          : await generatePlanPngBlob(exportOptions);

      downloadBlob(blob, `${baseName}.${format}`);
    } catch {
      setExportError(
        'Не удалось сформировать файл. Попробуйте другой формат или повторите попытку.'
      );
    } finally {
      setExportingFormat(null);
    }
  };

  useEffect(() => {
    if (!onRegisterExportPng) return;
    onRegisterExportPng(async () => {
      const svgEl = svgRef.current;
      if (!svgEl) return null;
      return generatePlanPngBlob({
        svgEl,
        canvasWidth: canvasSize.width,
        canvasHeight: canvasSize.height,
        fieldSize,
        summary,
      });
    });
    return () => {
      onRegisterExportPng(null);
    };
  }, [onRegisterExportPng, canvasSize.width, canvasSize.height, fieldSize, summary]);

  // Render CAD edge dimensions for any polygon or rectangle
  const renderShapeDimensions = (
    shape: LawnShape,
    pts: Point[],
    isObstacle: boolean
  ) => {
    if (!showDimensions || pts.length < 3) return null;
    const signed =
      shape.kind === 'polygon'
        ? polygonSignedArea(polygonToSampledPoints(shape))
        : polygonSignedArea(pts);
    const offsetPx = 22;

    return (
      <g className="pointer-events-none select-none">
        {pts.map((p1, idx) => {
          const p2 = pts[(idx + 1) % pts.length];
          const curveMid =
            shape.kind === 'polygon' ? (shape.edgeCurves?.[idx] ?? null) : null;
          const curved = isEdgeCurved(p1, curveMid, p2);
          const edgeLenMeters = curved
            ? quadraticArcLength(p1, curveMid, p2)
            : distance(p1, p2);
          if (edgeLenMeters < 0.2) return null;

          const s1 = worldToScreen(p1);
          const s2 = worldToScreen(p2);
          const screenLen = distance(s1, s2);
          if (screenLen < 18) return null;

          const normal = getOutwardNormal(p1, p2, signed);
          const chordMid: Point = {
            x: (s1.x + s2.x) / 2,
            y: (s1.y + s2.y) / 2,
          };
          const sCurve = curveMid ? worldToScreen(curveMid) : null;
          const outwardApexShift =
            curved && sCurve
              ? Math.max(
                  0,
                  (sCurve.x - chordMid.x) * normal.x +
                    (sCurve.y - chordMid.y) * normal.y
                )
              : 0;
          const effectiveOffset = offsetPx + outwardApexShift;

          const d1: Point = {
            x: s1.x + normal.x * effectiveOffset,
            y: s1.y + normal.y * effectiveOffset,
          };
          const d2: Point = {
            x: s2.x + normal.x * effectiveOffset,
            y: s2.y + normal.y * effectiveOffset,
          };

          const extStart1: Point = {
            x: s1.x + normal.x * 4,
            y: s1.y + normal.y * 4,
          };
          const extEnd1: Point = {
            x: s1.x + normal.x * (effectiveOffset + 5),
            y: s1.y + normal.y * (effectiveOffset + 5),
          };
          const extStart2: Point = {
            x: s2.x + normal.x * 4,
            y: s2.y + normal.y * 4,
          };
          const extEnd2: Point = {
            x: s2.x + normal.x * (effectiveOffset + 5),
            y: s2.y + normal.y * (effectiveOffset + 5),
          };

          const mid: Point = {
            x: (d1.x + d2.x) / 2,
            y: (d1.y + d2.y) / 2,
          };

          let angleDeg =
            (Math.atan2(s2.y - s1.y, s2.x - s1.x) * 180) / Math.PI;
          if (angleDeg > 90) angleDeg -= 180;
          if (angleDeg < -90) angleDeg += 180;

          const label = curved
            ? `~${formatMeters(edgeLenMeters)}`
            : formatMeters(edgeLenMeters);
          const strokeColor = isObstacle ? '#475569' : '#0F172A';
          const extColor = isObstacle ? '#94A3B8' : '#64748B';

          // Architectural 45° tick vector
          const ux = (s2.x - s1.x) / screenLen;
          const uy = (s2.y - s1.y) / screenLen;
          const tick = 4;

          return (
            <g key={`${shape.id}-dim-${idx}`}>
              <line
                x1={extStart1.x}
                y1={extStart1.y}
                x2={extEnd1.x}
                y2={extEnd1.y}
                stroke={extColor}
                strokeWidth={1}
                strokeDasharray="2 2"
              />
              <line
                x1={extStart2.x}
                y1={extStart2.y}
                x2={extEnd2.x}
                y2={extEnd2.y}
                stroke={extColor}
                strokeWidth={1}
                strokeDasharray="2 2"
              />
              <line
                x1={d1.x}
                y1={d1.y}
                x2={d2.x}
                y2={d2.y}
                stroke={strokeColor}
                strokeWidth={1.1}
              />
              {/* Ticks */}
              <line
                x1={d1.x - (ux + normal.x) * tick}
                y1={d1.y - (uy + normal.y) * tick}
                x2={d1.x + (ux + normal.x) * tick}
                y2={d1.y + (uy + normal.y) * tick}
                stroke={strokeColor}
                strokeWidth={1.4}
              />
              <line
                x1={d2.x - (ux + normal.x) * tick}
                y1={d2.y - (uy + normal.y) * tick}
                x2={d2.x + (ux + normal.x) * tick}
                y2={d2.y + (uy + normal.y) * tick}
                stroke={strokeColor}
                strokeWidth={1.4}
              />

              <g transform={`translate(${mid.x}, ${mid.y}) rotate(${angleDeg})`}>
                {(() => {
                  const boxW = Math.max(46, label.length * 6.8 + 12);
                  return (
                    <rect
                      x={-boxW / 2}
                      y={-9}
                      width={boxW}
                      height={18}
                      rx={3}
                      fill="#FFFFFF"
                      stroke={isObstacle ? '#CBD5E1' : '#94A3B8'}
                      strokeWidth={0.8}
                    />
                  );
                })()}
                <text
                  x={0}
                  y={3.5}
                  textAnchor="middle"
                  fill={strokeColor}
                  fontSize={10.5}
                  fontWeight={600}
                  fontFamily="JetBrains Mono, monospace"
                >
                  {label}
                </text>
              </g>
            </g>
          );
        })}

        {/* Optional interior vertex angles */}
        {showAngles &&
          pts.map((curr, idx) => {
            const prev = pts[(idx - 1 + pts.length) % pts.length];
            const next = pts[(idx + 1) % pts.length];
            const deg = getVertexInteriorAngleDeg(prev, curr, next);
            const sc = worldToScreen(curr);
            const cWorld = shapeCenter(shape);
            const cScreen = worldToScreen(cWorld);
            const dx = cScreen.x - sc.x;
            const dy = cScreen.y - sc.y;
            const len = Math.hypot(dx, dy) || 1;
            const lx = sc.x + (dx / len) * 18;
            const ly = sc.y + (dy / len) * 18;
            return (
              <text
                key={`${shape.id}-ang-${idx}`}
                x={lx}
                y={ly + 3}
                textAnchor="middle"
                fill="#1E293B"
                fontSize={9.5}
                fontWeight={500}
                fontFamily="JetBrains Mono, monospace"
              >
                {deg}°
              </text>
            );
          })}
      </g>
    );
  };

  // Adaptive Grid & Ruler Ticks based on real screen pixel spacing across full viewport
  const { gridStepMeters, majorStepMeters } = useMemo(() => {
    const minor =
      0.5 * pxPerMeter >= 18
        ? 0.5
        : ([1, 2, 5, 10, 20, 25].find((step) => step * pxPerMeter >= 12) ??
          25);
    const major =
      [2, 5, 10, 20, 25, 50].find(
        (step) => step >= minor * 2 && step * pxPerMeter >= 64
      ) ?? 50;
    return { gridStepMeters: minor, majorStepMeters: major };
  }, [pxPerMeter]);

  const verticalTicks = useMemo(() => {
    const minWorldX = (rulerOffset - origin.x) / pxPerMeter;
    const maxWorldX = (canvasSize.width - origin.x) / pxPerMeter;
    const startIdx = Math.floor(minWorldX / gridStepMeters);
    const endIdx = Math.ceil(maxWorldX / gridStepMeters);
    const arr: number[] = [];
    for (let i = startIdx; i <= endIdx; i++) {
      arr.push(roundTo(i * gridStepMeters, 2));
    }
    return arr;
  }, [canvasSize.width, gridStepMeters, origin.x, pxPerMeter]);

  const horizontalTicks = useMemo(() => {
    const minWorldY = (rulerOffset - origin.y) / pxPerMeter;
    const maxWorldY = (canvasSize.height - origin.y) / pxPerMeter;
    const startIdx = Math.floor(minWorldY / gridStepMeters);
    const endIdx = Math.ceil(maxWorldY / gridStepMeters);
    const arr: number[] = [];
    for (let i = startIdx; i <= endIdx; i++) {
      arr.push(roundTo(i * gridStepMeters, 2));
    }
    return arr;
  }, [canvasSize.height, gridStepMeters, origin.y, pxPerMeter]);

  const selectedEdges = useMemo(() => {
    if (!selectedShape) return [];
    return shapeEdges(selectedShape);
  }, [selectedShape]);

  // Helper for tool button styles (slightly taller tap target on mobile; desktop unchanged)
  const toolButtonClass = (active: boolean) =>
    `inline-flex items-center gap-1.5 px-3 py-2.5 lg:py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
      active
        ? 'bg-[#141C18] text-white'
        : 'bg-white text-[#2F3B34] border border-[#DCE2D8] hover:bg-[#EEF1EC]'
    }`;

  return (
    <section id="planner" className="py-12 sm:py-16 border-b border-[#DCE2D8]">
      <div className="max-w-[1760px] mx-auto px-3 sm:px-5 lg:px-6">
        {/* Section Header */}
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 mb-6">
          <div>
            <p className="text-xs font-medium text-[#15803D] mb-1.5">
              Интерактивный чертёж · Вид сверху
            </p>
            <h2
              className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-[#141C18]"
              style={{ textWrap: 'balance' }}
            >
              Начертите ваш газон с автоматической простановкой размеров
            </h2>
          </div>

          {/* Preset switcher & Video Tutorial trigger */}
          <div className="flex flex-wrap items-center gap-2">
            <a
              href="https://avpoliv.ru/"
              target="_top"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md bg-white border border-[#C6D1C2] text-[#141C18] hover:border-[#15803D] hover:text-[#15803D] transition-colors whitespace-nowrap shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5 shrink-0" />
              <span>На главную</span>
            </a>
            <button
              type="button"
              onClick={onOpenTutorial}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md bg-[#EEF7F1] border border-[#86EFAC] text-[#14532D] hover:bg-[#DCFCE7] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              <span>Видеоинструкция</span>
            </button>
            <div className="h-4 w-px bg-[#DCE2D8] mx-0.5 hidden sm:block" />
            <span className="text-xs text-[#57665E] mr-1">Шаблоны:</span>
            {FIELD_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => handleLoadPreset(preset.id)}
                className="px-3 py-1.5 text-xs font-medium rounded-md bg-white border border-[#DCE2D8] text-[#2F3B34] hover:border-[#15803D] hover:text-[#15803D] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {preset.label}
              </button>
            ))}
          </div>
        </div>

        {/* Main CAD Workspace Frame */}
        {isExpanded && (
          <div
            className="fixed inset-0 z-40 bg-[#141C18]/55 backdrop-blur-xs"
            onClick={() => setIsExpanded(false)}
          />
        )}
        <div
          className={
            isExpanded
              ? 'fixed inset-0 sm:inset-3 z-50 flex flex-col bg-white border-0 sm:border sm:border-[#DCE2D8] rounded-none sm:rounded-xl overflow-hidden shadow-2xl'
              : 'bg-white border border-[#DCE2D8] rounded-xl overflow-hidden'
          }
        >
          {/* Top Toolbar */}
          <div className="px-2.5 sm:px-4 py-2.5 lg:py-3 border-b border-[#DCE2D8] bg-[#F9FAF8] flex flex-col lg:flex-row lg:flex-wrap lg:items-center justify-between gap-2 lg:gap-3 shrink-0">
            {/* Drawing Tools */}
            <div className="flex flex-nowrap overflow-x-auto pb-0.5 lg:pb-0 lg:flex-wrap lg:overflow-visible items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setPolyPoints([]);
                  setTool('select');
                }}
                className={toolButtonClass(tool === 'select')}
                title="Выбрать и редактировать точки (Esc)"
              >
                <MousePointer2 className="w-3.5 h-3.5" />
                <span>Выбор</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setPolyPoints([]);
                  setTool('rect');
                }}
                className={toolButtonClass(tool === 'rect')}
                title="Начертить прямоугольный газон"
              >
                <Square className="w-3.5 h-3.5" />
                <span>Прямоугольник</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setPolyPoints([]);
                  setTool('polygon');
                }}
                className={toolButtonClass(tool === 'polygon')}
                title="Начертить многоугольник любой формы по точкам"
              >
                <Pentagon className="w-3.5 h-3.5" />
                <span>Многоугольник</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setPolyPoints([]);
                  setTool('circle');
                }}
                className={toolButtonClass(tool === 'circle')}
                title="Начертить круглый газон или клумбу"
              >
                <CircleIcon className="w-3.5 h-3.5" />
                <span>Круг</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setPolyPoints([]);
                  setTool('obstacle_rect');
                }}
                className={toolButtonClass(tool === 'obstacle_rect')}
                title="Начертить дом или террасу без полива (с прямыми углами)"
              >
                <SquareSlash className="w-3.5 h-3.5" />
                <span>Дом</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setPolyPoints([]);
                  setTool('obstacle_poly');
                }}
                className={toolButtonClass(tool === 'obstacle_poly')}
                title="Начертить дорожку сложной или изогнутой формы по точкам"
              >
                <Pentagon className="w-3.5 h-3.5" />
                <span>Дорожка</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setPolyPoints([]);
                  setTool('tree');
                }}
                className={toolButtonClass(tool === 'tree')}
                title="Разместить эскиз дерева на участке (вид сверху, с масштабированием кроны)"
              >
                <TreeDeciduous className="w-3.5 h-3.5" />
                <span>Дерево</span>
              </button>
            </div>

            {/* Drafting layer toggles & history */}
            <div className="flex flex-nowrap overflow-x-auto pb-0.5 lg:pb-0 lg:flex-wrap lg:overflow-visible items-center gap-1.5">
              <button
                type="button"
                onClick={() => setShowDimensions((v) => !v)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-2 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  showDimensions
                    ? 'bg-[#EEF7F1] border-[#86EFAC] text-[#14532D]'
                    : 'bg-white border-[#DCE2D8] text-[#57665E]'
                }`}
                title="Показывать автоматические размеры в метрах"
              >
                <Ruler className="w-3.5 h-3.5" />
                <span>Размеры</span>
              </button>

              <button
                type="button"
                onClick={() => setShowSprinklers((v) => !v)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-2 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  showSprinklers
                    ? 'bg-[#EFF8FF] border-[#7DD3FC] text-[#0369A1]'
                    : 'bg-white border-[#DCE2D8] text-[#57665E]'
                }`}
                title="Показать ориентировочное покрытие дождевателей"
              >
                <Droplets className="w-3.5 h-3.5" />
                <span>Полив</span>
              </button>

              <button
                type="button"
                onClick={() => setShowAngles((v) => !v)}
                className={`inline-flex items-center gap-1 px-2.5 py-2 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  showAngles
                    ? 'bg-[#EEF1EC] border-[#9FB0A5] text-[#141C18]'
                    : 'bg-white border-[#DCE2D8] text-[#57665E]'
                }`}
                title="Показывать углы в вершинах"
              >
                <span>Углы</span>
              </button>

              <button
                type="button"
                onClick={() =>
                  setSnapStep((s) =>
                    s === 0.5 ? 1 : s === 1 ? 2 : s === 2 ? 0 : 0.5
                  )
                }
                className="inline-flex items-center gap-1.5 px-2.5 py-2 text-xs font-medium rounded-md border border-[#DCE2D8] bg-white text-[#2F3B34] hover:bg-[#EEF1EC] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                title="Шаг привязки к сетке"
              >
                <Grid3X3 className="w-3.5 h-3.5" />
                <span className="font-mono-tech">
                  {snapStep > 0 ? `${snapStep} м` : 'Своб.'}
                </span>
              </button>

              <div className="h-5 w-px bg-[#DCE2D8] mx-1 hidden sm:block" />

              <button
                type="button"
                onClick={handleUndo}
                disabled={historyIdx <= 0}
                title="Отменить (Ctrl+Z)"
                className="p-2 rounded-md border border-[#DCE2D8] bg-white text-[#2F3B34] hover:bg-[#EEF1EC] disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
              >
                <Undo2 className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                onClick={handleRedo}
                disabled={historyIdx >= history.length - 1}
                title="Повторить"
                className="p-2 rounded-md border border-[#DCE2D8] bg-white text-[#2F3B34] hover:bg-[#EEF1EC] disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
              >
                <Redo2 className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                onClick={handleClearAll}
                title="Очистить поле"
                className="inline-flex items-center gap-1 px-2.5 py-2 text-xs font-medium rounded-md border border-[#DCE2D8] bg-white text-[#7F1D1D] hover:bg-[#FEF2F2] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Eraser className="w-3.5 h-3.5" />
                <span>Очистить</span>
              </button>

              {isExpanded && (
                <button
                  type="button"
                  onClick={() => setMobileInspectorOpen((v) => !v)}
                  className={`lg:hidden inline-flex items-center gap-1.5 px-2.5 py-2.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    mobileInspectorOpen
                      ? 'bg-[#141C18] border-[#141C18] text-white'
                      : 'bg-white border-[#DCE2D8] text-[#141C18]'
                  }`}
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  <span>Параметры</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setIsExpanded((v) => {
                    if (v) setMobileInspectorOpen(false);
                    return !v;
                  });
                }}
                title={
                  isExpanded
                    ? 'Свернуть холст (Esc)'
                    : 'Развернуть холст на весь экран'
                }
                className={`inline-flex items-center gap-1.5 px-2.5 py-2.5 lg:py-2 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  isExpanded
                    ? 'bg-[#15803D] border-[#15803D] text-white hover:bg-[#166534]'
                    : 'bg-white border-[#DCE2D8] text-[#141C18] hover:bg-[#EEF1EC]'
                }`}
              >
                {isExpanded ? (
                  <>
                    <Shrink className="w-3.5 h-3.5" />
                    <span>Свернуть</span>
                  </>
                ) : (
                  <>
                    <Expand className="w-3.5 h-3.5" />
                    <span>На весь экран</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Workspace Split: Canvas + Inspector */}
          <div
            className={`grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_320px] xl:grid-cols-[minmax(0,1fr)_340px] ${
              isExpanded ? 'flex-1 min-h-0' : ''
            }`}
          >
            {/* Drawing Canvas Area */}
            <div className="min-w-0 min-h-0 flex flex-col relative border-b lg:border-b-0 lg:border-r border-[#DCE2D8] bg-[#FCFDFB]">
              {/* Contextual instruction bar */}
              <div className="px-3 sm:px-4 py-2 border-b border-[#EEF1EC] bg-[#F7F8F6] flex flex-wrap items-center justify-between gap-2 text-xs text-[#4A5850]">
                <div>
                  {tool === 'select' && (
                    <>
                      <span className="hidden lg:inline">
                        ЛКМ по линии — угол · ПКМ по линии газона или дорожки — дуга · Двойной клик по названию — переименовать · Двойной клик по точке — удалить / выпрямить
                      </span>
                      <span className="lg:hidden">
                        Тяните фигуру или точки · 1 палец по пустому фону или 2 пальца — двигать и масштабировать холст
                      </span>
                    </>
                  )}
                  {tool === 'rect' && (
                    <>
                      <span className="hidden lg:inline">
                        Зажмите левую кнопку мыши и растяните прямоугольный газон — размеры в метрах проставятся автоматически
                      </span>
                      <span className="lg:hidden">
                        Потяните пальцем по экрану, чтобы начертить прямоугольный газон
                      </span>
                    </>
                  )}
                  {tool === 'obstacle_rect' && (
                    <>
                      <span className="hidden lg:inline">
                        Начертите прямоугольник дома или террасы — эта площадь исключится из полива (контур с прямыми гранями)
                      </span>
                      <span className="lg:hidden">
                        Потяните пальцем, чтобы отметить дом или террасу без полива
                      </span>
                    </>
                  )}
                  {tool === 'circle' && (
                    <>
                      <span className="hidden lg:inline">
                        Нажмите в центре круга и потяните наружу, чтобы задать радиус газона или клумбы
                      </span>
                      <span className="lg:hidden">
                        Коснитесь центра и потяните наружу для радиуса круга
                      </span>
                    </>
                  )}
                  {tool === 'polygon' && (
                    <>
                      <span className="hidden lg:inline">
                        Кликайте по углам газона · Чтобы замкнуть контур, нажмите на первую точку или кнопку «Замкнуть»
                      </span>
                      <span className="lg:hidden">
                        Ставьте точки по углам газона · Затем нажмите «Замкнуть контур»
                      </span>
                    </>
                  )}
                  {tool === 'obstacle_poly' && (
                    <>
                      <span className="hidden lg:inline">
                        Кликайте по точкам дорожки · После замыкания контура её можно изогнуть в плавные дуги правой кнопкой мыши
                      </span>
                      <span className="lg:hidden">
                        Ставьте точки по контуру дорожки · Затем нажмите «Замкнуть контур»
                      </span>
                    </>
                  )}
                  {tool === 'tree' && (
                    <>
                      <span className="hidden lg:inline">
                        Кликните для стандартного дерева (Ø 4 м) или потяните, чтобы сразу задать диаметр кроны
                      </span>
                      <span className="lg:hidden">
                        Коснитесь поля для дерева (Ø 4 м) или потяните для размера кроны
                      </span>
                    </>
                  )}
                </div>

                {polyPoints.length > 0 && (
                  <div className="flex items-center gap-2">
                    {polyPoints.length >= 3 && (
                      <button
                        type="button"
                        onClick={closeActivePolygon}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#15803D] text-white font-medium hover:bg-[#166534] cursor-pointer"
                      >
                        <Check className="w-3 h-3" />
                        <span>Замкнуть контур</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setPolyPoints([])}
                      className="px-2 py-1 rounded border border-[#DCE2D8] bg-white text-[#4A5850] hover:text-[#141C18] cursor-pointer"
                    >
                      Отмена
                    </button>
                  </div>
                )}
              </div>

              {/* Interactive SVG Viewport */}
              <div
                ref={containerRef}
                className={
                  isExpanded
                    ? 'relative w-full flex-1 min-h-[260px] overflow-hidden touch-none select-none'
                    : 'relative w-full flex-1 min-h-[420px] sm:min-h-[560px] lg:min-h-[760px] overflow-hidden touch-none select-none'
                }
              >
                <svg
                  ref={svgRef}
                  width="100%"
                  height="100%"
                  onPointerDown={handleCanvasPointerDown}
                  onPointerMove={handleCanvasPointerMove}
                  onPointerUp={handleCanvasPointerUp}
                  onPointerCancel={handleCanvasPointerCancel}
                  onContextMenu={(e) => {
                    if (tool === 'select') e.preventDefault();
                  }}
                  onDoubleClick={(ev) => {
                    if (
                      (tool === 'polygon' || tool === 'obstacle_poly') &&
                      polyPoints.length >= 3
                    ) {
                      closeActivePolygon();
                      return;
                    }
                    if (tool !== 'select') return;
                    const rect = ev.currentTarget.getBoundingClientRect();
                    const screenPt = {
                      x: ev.clientX - rect.left,
                      y: ev.clientY - rect.top,
                    };
                    const rawWorld = screenToWorldRaw(screenPt.x, screenPt.y);

                    // If user double-clicked a curve handle on selected polygon, straighten that edge
                    if (
                      selectedShape &&
                      selectedShape.kind === 'polygon' &&
                      shapeSupportsCurves(selectedShape)
                    ) {
                      const curveIdx = (selectedShape.edgeCurves ?? []).findIndex(
                        (c) => c && distance(screenPt, worldToScreen(c)) <= 10
                      );
                      if (curveIdx !== -1) {
                        handleClearEdgeCurve(selectedShape.id, curveIdx);
                        return;
                      }
                    }

                    // If user double-clicked a vertex handle on selected polygon, remove that vertex
                    if (
                      selectedShape &&
                      selectedShape.kind === 'polygon' &&
                      selectedShape.points.length > 3
                    ) {
                      const vertexIdx = selectedShape.points.findIndex(
                        (pt) => distance(screenPt, worldToScreen(pt)) <= 10
                      );
                      if (vertexIdx !== -1) {
                        handleRemovePolygonVertex(selectedShape.id, vertexIdx);
                        return;
                      }
                    }

                    // Otherwise open inline rename for the top-most object under cursor
                    const rank: Record<ZoneType, number> = {
                      lawn: 0,
                      obstacle: 1,
                      tree: 2,
                    };
                    const visualOrder = [...shapes].sort(
                      (a, b) => rank[a.zoneType] - rank[b.zoneType]
                    );
                    let hit: LawnShape | null = null;
                    for (let i = visualOrder.length - 1; i >= 0; i--) {
                      if (pointInShape(rawWorld, visualOrder[i])) {
                        hit = visualOrder[i];
                        break;
                      }
                    }
                    if (!hit) {
                      for (let i = visualOrder.length - 1; i >= 0; i--) {
                        const cScreen = worldToScreen(
                          shapeCenter(visualOrder[i])
                        );
                        if (distance(screenPt, cScreen) <= 36) {
                          hit = visualOrder[i];
                          break;
                        }
                      }
                    }
                    if (hit) {
                      startCanvasRename(hit);
                    }
                  }}
                  onWheel={handleWheel}
                  className={
                    spacePressed || dragState?.mode === 'pan'
                      ? 'cursor-grab active:cursor-grabbing'
                      : tool === 'select'
                        ? 'cursor-default'
                        : 'cursor-crosshair'
                  }
                >
                  <defs>
                    <pattern
                      id="lawn-hatch"
                      width="10"
                      height="10"
                      patternUnits="userSpaceOnUse"
                      patternTransform="rotate(45)"
                    >
                      <line
                        x1="0"
                        y1="0"
                        x2="0"
                        y2="10"
                        stroke="#16A34A"
                        strokeWidth="1"
                        strokeOpacity="0.12"
                      />
                    </pattern>
                    <pattern
                      id="obstacle-hatch"
                      width="8"
                      height="8"
                      patternUnits="userSpaceOnUse"
                      patternTransform="rotate(-45)"
                    >
                      <line
                        x1="0"
                        y1="0"
                        x2="0"
                        y2="8"
                        stroke="#475569"
                        strokeWidth="1.5"
                        strokeOpacity="0.24"
                      />
                    </pattern>
                  </defs>

                  {/* Full-Canvas Background + Active Field Paper + Continuous Scaled Grid */}
                  <rect
                    x={0}
                    y={0}
                    width={canvasSize.width}
                    height={canvasSize.height}
                    fill="#F3F5F1"
                  />

                  {/* Active Site Field Bounds */}
                  <rect
                    x={origin.x}
                    y={origin.y}
                    width={fieldSize.width * pxPerMeter}
                    height={fieldSize.height * pxPerMeter}
                    fill="#FFFFFF"
                    stroke="#94A3B8"
                    strokeWidth={1.2}
                    strokeDasharray="6 3"
                  />

                  {/* Continuous Full-Viewport Metric Grid Lines */}
                  <g className="pointer-events-none">
                    {verticalTicks.map((x) => {
                      const sx = origin.x + x * pxPerMeter;
                      const isOrigin = Math.abs(x) < 0.001;
                      const mod = Math.abs(x % majorStepMeters);
                      const isMajor =
                        mod < 0.01 || Math.abs(mod - majorStepMeters) < 0.01;
                      return (
                        <line
                          key={`gx-${x}`}
                          x1={sx}
                          y1={rulerOffset}
                          x2={sx}
                          y2={canvasSize.height}
                          stroke={
                            isOrigin
                              ? '#94A3B8'
                              : isMajor
                                ? '#D5DDD0'
                                : '#E9EEE6'
                          }
                          strokeWidth={isOrigin ? 1.2 : isMajor ? 1 : 0.75}
                        />
                      );
                    })}
                    {horizontalTicks.map((y) => {
                      const sy = origin.y + y * pxPerMeter;
                      const isOrigin = Math.abs(y) < 0.001;
                      const mod = Math.abs(y % majorStepMeters);
                      const isMajor =
                        mod < 0.01 || Math.abs(mod - majorStepMeters) < 0.01;
                      return (
                        <line
                          key={`gy-${y}`}
                          x1={rulerOffset}
                          y1={sy}
                          x2={canvasSize.width}
                          y2={sy}
                          stroke={
                            isOrigin
                              ? '#94A3B8'
                              : isMajor
                                ? '#D5DDD0'
                                : '#E9EEE6'
                          }
                          strokeWidth={isOrigin ? 1.2 : isMajor ? 1 : 0.75}
                        />
                      );
                    })}
                  </g>

                  {/* Drawn Shapes: Lawns -> Obstacles -> Trees */}
                  {[...shapes]
                    .sort((a, b) => {
                      const rank: Record<ZoneType, number> = {
                        lawn: 0,
                        obstacle: 1,
                        tree: 2,
                      };
                      return rank[a.zoneType] - rank[b.zoneType];
                    })
                    .map((shape) => {
                      const isSelected = shape.id === selectedId;
                      const isObstacle = shape.zoneType === 'obstacle';
                      const areaInfo = shapeAreaDetails.get(shape.id);
                      const area = areaInfo ? areaInfo.net : shapeArea(shape);
                      const center = worldToScreen(shapeCenter(shape));

                      const fillBase = isObstacle
                        ? '#E2E8F0'
                        : 'rgba(34, 197, 94, 0.16)';
                      const strokeColor = isSelected
                        ? '#0F172A'
                        : isObstacle
                          ? '#475569'
                          : '#15803D';

                      if (shape.kind === 'rect') {
                        const tl = worldToScreen({ x: shape.x, y: shape.y });
                        const wPx = shape.width * pxPerMeter;
                        const hPx = shape.height * pxPerMeter;
                        const pts = rectToPoints(shape);

                        return (
                          <g key={shape.id}>
                            <rect
                              x={tl.x}
                              y={tl.y}
                              width={wPx}
                              height={hPx}
                              fill={fillBase}
                              stroke={strokeColor}
                              strokeWidth={isSelected ? 2.2 : 1.5}
                            />
                            <rect
                              x={tl.x}
                              y={tl.y}
                              width={wPx}
                              height={hPx}
                              fill={
                                isObstacle
                                  ? 'url(#obstacle-hatch)'
                                  : 'url(#lawn-hatch)'
                              }
                              className="pointer-events-none"
                            />
                            {renderShapeDimensions(shape, pts, isObstacle)}

                            {/* Center label */}
                            {wPx > 55 && hPx > 34 && (
                              <g className="select-none">
                                {canvasRename?.shapeId !== shape.id && (
                                  <text
                                    x={center.x}
                                    y={center.y - 3}
                                    textAnchor="middle"
                                    fill={isObstacle ? '#334155' : '#14532D'}
                                    fontSize={12}
                                    fontWeight={600}
                                    className={
                                      tool === 'select'
                                        ? 'cursor-text'
                                        : 'pointer-events-none'
                                    }
                                  >
                                    {shape.name}
                                    {tool === 'select' && (
                                      <title>
                                        Дважды кликните, чтобы переименовать
                                      </title>
                                    )}
                                  </text>
                                )}
                                <text
                                  x={center.x}
                                  y={center.y + 12}
                                  textAnchor="middle"
                                  fill={isObstacle ? '#475569' : '#15803D'}
                                  fontSize={11}
                                  fontFamily="JetBrains Mono, monospace"
                                  fontWeight={600}
                                  className="pointer-events-none"
                                >
                                  {formatArea(area)}
                                </text>
                              </g>
                            )}

                            {/* Interactive edges & handles when selected (add points anywhere on rect edge to make complex shape) */}
                            {isSelected && tool === 'select' && (
                              <>
                                {pts.map((pt, idx) => {
                                  const nextPt = pts[(idx + 1) % pts.length];
                                  const s1 = worldToScreen(pt);
                                  const s2 = worldToScreen(nextPt);
                                  const midScreen = {
                                    x: (s1.x + s2.x) / 2,
                                    y: (s1.y + s2.y) / 2,
                                  };
                                  return (
                                    <g key={`${shape.id}-rect-edge-${idx}`}>
                                      <line
                                        x1={s1.x}
                                        y1={s1.y}
                                        x2={s2.x}
                                        y2={s2.y}
                                        stroke="transparent"
                                        strokeWidth={14}
                                        className="cursor-copy"
                                        onContextMenu={(ev) => ev.preventDefault()}
                                        onPointerMove={(ev) => {
                                          if (dragState) return;
                                          const svgRect =
                                            svgRef.current?.getBoundingClientRect();
                                          if (!svgRect) return;
                                          const world = screenToWorldRaw(
                                            ev.clientX - svgRect.left,
                                            ev.clientY - svgRect.top
                                          );
                                          setHoveredEdgePoint({
                                            shapeId: shape.id,
                                            edgeIdx: idx,
                                            worldPt: projectOnEdge(
                                              world,
                                              pt,
                                              nextPt
                                            ),
                                          });
                                        }}
                                        onPointerLeave={() =>
                                          setHoveredEdgePoint((prev) =>
                                            prev?.shapeId === shape.id &&
                                            prev?.edgeIdx === idx
                                              ? null
                                              : prev
                                          )
                                        }
                                        onPointerDown={(ev) => {
                                          ev.stopPropagation();
                                          const svgRect =
                                            svgRef.current?.getBoundingClientRect();
                                          const world = svgRect
                                            ? screenToWorldRaw(
                                                ev.clientX - svgRect.left,
                                                ev.clientY - svgRect.top
                                              )
                                            : {
                                                x: (pt.x + nextPt.x) / 2,
                                                y: (pt.y + nextPt.y) / 2,
                                              };
                                          const projected = projectOnEdge(
                                            world,
                                            pt,
                                            nextPt
                                          );
                                          if (ev.button === 2) {
                                            if (shapeSupportsCurves(shape)) {
                                              handleStartEdgeCurve(
                                                shape.id,
                                                idx,
                                                projected,
                                                ev.pointerId
                                              );
                                            }
                                            return;
                                          }
                                          if (ev.button !== 0) return;
                                          handleInsertVertexOnEdge(
                                            shape.id,
                                            idx,
                                            projected,
                                            true,
                                            ev.pointerId
                                          );
                                        }}
                                      />
                                      {distance(s1, s2) >= 30 && (
                                        <g
                                          className="cursor-pointer opacity-75 hover:opacity-100"
                                          onPointerDown={(ev) => {
                                            ev.stopPropagation();
                                            handleInsertVertexOnEdge(
                                              shape.id,
                                              idx,
                                              undefined,
                                              true,
                                              ev.pointerId
                                            );
                                          }}
                                        >
                                          <circle
                                            cx={midScreen.x}
                                            cy={midScreen.y}
                                            r={6}
                                            fill="#FFFFFF"
                                            stroke={isObstacle ? '#334155' : '#15803D'}
                                            strokeWidth={1.2}
                                          />
                                          <text
                                            x={midScreen.x}
                                            y={midScreen.y + 3.5}
                                            textAnchor="middle"
                                            fill={isObstacle ? '#334155' : '#15803D'}
                                            fontSize={10}
                                            fontWeight={700}
                                          >
                                            +
                                          </text>
                                        </g>
                                      )}
                                    </g>
                                  );
                                })}

                                {hoveredEdgePoint?.shapeId === shape.id &&
                                  !dragState && (() => {
                                    const hp = worldToScreen(
                                      hoveredEdgePoint.worldPt
                                    );
                                    return (
                                      <circle
                                        cx={hp.x}
                                        cy={hp.y}
                                        r={5.5}
                                        fill={isObstacle ? '#334155' : '#15803D'}
                                        stroke="#FFFFFF"
                                        strokeWidth={1.8}
                                        className="pointer-events-none"
                                      />
                                    );
                                  })()}

                                {pts.map((pt, cornerIdx) => {
                                  const sc = worldToScreen(pt);
                                  const opp = pts[(cornerIdx + 2) % 4];
                                  return (
                                    <g
                                      key={`${shape.id}-handle-${cornerIdx}`}
                                      className="cursor-nwse-resize"
                                      onPointerDown={(ev) => {
                                        ev.stopPropagation();
                                        svgRef.current?.setPointerCapture(
                                          ev.pointerId
                                        );
                                        setDragState({
                                          mode: 'resize-rect',
                                          shapeId: shape.id,
                                          cornerIndex: cornerIdx,
                                          anchor: opp,
                                        });
                                      }}
                                    >
                                      {isCoarsePointer && (
                                        <circle
                                          cx={sc.x}
                                          cy={sc.y}
                                          r={18}
                                          fill="transparent"
                                        />
                                      )}
                                      <rect
                                        x={sc.x - 5}
                                        y={sc.y - 5}
                                        width={10}
                                        height={10}
                                        rx={2}
                                        fill="#FFFFFF"
                                        stroke="#0F172A"
                                        strokeWidth={2}
                                      />
                                    </g>
                                  );
                                })}
                              </>
                            )}
                          </g>
                        );
                      }

                      if (shape.kind === 'circle') {
                        const cScreen = worldToScreen({
                          x: shape.cx,
                          y: shape.cy,
                        });
                        const rPx = shape.radius * pxPerMeter;
                        const rimHandle = {
                          x: cScreen.x + rPx,
                          y: cScreen.y,
                        };
                        return (
                          <g key={shape.id}>
                            <circle
                              cx={cScreen.x}
                              cy={cScreen.y}
                              r={rPx}
                              fill={fillBase}
                              stroke={strokeColor}
                              strokeWidth={isSelected ? 2.2 : 1.5}
                            />
                            <circle
                              cx={cScreen.x}
                              cy={cScreen.y}
                              r={rPx}
                              fill={
                                isObstacle
                                  ? 'url(#obstacle-hatch)'
                                  : 'url(#lawn-hatch)'
                              }
                              className="pointer-events-none"
                            />

                            {/* Diameter & Radius CAD annotation */}
                            {showDimensions && (() => {
                              const circleLabel = `R ${roundTo(shape.radius, 1)} м · Ø ${roundTo(shape.radius * 2, 1)} м`;
                              const boxW = Math.max(84, circleLabel.length * 6.8 + 14);
                              return (
                                <g className="pointer-events-none select-none">
                                  <line
                                    x1={cScreen.x - rPx}
                                    y1={cScreen.y}
                                    x2={cScreen.x + rPx}
                                    y2={cScreen.y}
                                    stroke="#0F172A"
                                    strokeWidth={1.1}
                                    strokeDasharray="4 3"
                                  />
                                  <circle
                                    cx={cScreen.x}
                                    cy={cScreen.y}
                                    r={2.5}
                                    fill="#0F172A"
                                  />
                                  <rect
                                    x={cScreen.x - boxW / 2}
                                    y={cScreen.y - rPx - 24}
                                    width={boxW}
                                    height={18}
                                    rx={3}
                                    fill="#FFFFFF"
                                    stroke="#94A3B8"
                                    strokeWidth={0.8}
                                  />
                                  <text
                                    x={cScreen.x}
                                    y={cScreen.y - rPx - 11.5}
                                    textAnchor="middle"
                                    fill="#0F172A"
                                    fontSize={10.5}
                                    fontWeight={600}
                                    fontFamily="JetBrains Mono, monospace"
                                  >
                                    {circleLabel}
                                  </text>
                                </g>
                              );
                            })()}

                            {rPx > 28 && (
                              <g className="select-none">
                                {canvasRename?.shapeId !== shape.id && (
                                  <text
                                    x={cScreen.x}
                                    y={cScreen.y - 6}
                                    textAnchor="middle"
                                    fill={isObstacle ? '#334155' : '#14532D'}
                                    fontSize={11.5}
                                    fontWeight={600}
                                    className={
                                      tool === 'select'
                                        ? 'cursor-text'
                                        : 'pointer-events-none'
                                    }
                                  >
                                    {shape.name}
                                    {tool === 'select' && (
                                      <title>
                                        Дважды кликните, чтобы переименовать
                                      </title>
                                    )}
                                  </text>
                                )}
                                <text
                                  x={cScreen.x}
                                  y={cScreen.y + 14}
                                  textAnchor="middle"
                                  fill={isObstacle ? '#475569' : '#15803D'}
                                  fontSize={11}
                                  fontFamily="JetBrains Mono, monospace"
                                  fontWeight={600}
                                  className="pointer-events-none"
                                >
                                  {formatArea(area)}
                                </text>
                              </g>
                            )}

                            {isSelected && tool === 'select' && (
                              <g
                                className="cursor-ew-resize"
                                onPointerDown={(ev) => {
                                  ev.stopPropagation();
                                  svgRef.current?.setPointerCapture(
                                    ev.pointerId
                                  );
                                  setDragState({
                                    mode: 'resize-circle',
                                    shapeId: shape.id,
                                  });
                                }}
                              >
                                {isCoarsePointer && (
                                  <circle
                                    cx={rimHandle.x}
                                    cy={rimHandle.y}
                                    r={18}
                                    fill="transparent"
                                  />
                                )}
                                <circle
                                  cx={rimHandle.x}
                                  cy={rimHandle.y}
                                  r={6}
                                  fill="#FFFFFF"
                                  stroke="#0F172A"
                                  strokeWidth={2}
                                />
                              </g>
                            )}
                          </g>
                        );
                      }

                      if (shape.kind === 'tree') {
                        const cScreen = worldToScreen({
                          x: shape.cx,
                          y: shape.cy,
                        });
                        const rPx = shape.radius * pxPerMeter;
                        const canopyD = buildTreeCanopyPath(
                          cScreen.x,
                          cScreen.y,
                          rPx
                        );
                        const innerCanopyD = buildTreeCanopyPath(
                          cScreen.x,
                          cScreen.y,
                          rPx * 0.62
                        );
                        const trunkR = Math.max(3, Math.min(7, rPx * 0.12));
                        const branchCount = 5;
                        const branches = Array.from(
                          { length: branchCount },
                          (_, bi) => {
                            const angle =
                              (bi * 2 * Math.PI) / branchCount - Math.PI / 5;
                            const len = rPx * 0.66;
                            const bx = cScreen.x + Math.cos(angle) * len;
                            const by = cScreen.y + Math.sin(angle) * len;
                            const midX = cScreen.x + Math.cos(angle) * len * 0.55;
                            const midY = cScreen.y + Math.sin(angle) * len * 0.55;
                            const forkAngle = angle + (bi % 2 === 0 ? 0.48 : -0.48);
                            const fx =
                              midX + Math.cos(forkAngle) * len * 0.34;
                            const fy =
                              midY + Math.sin(forkAngle) * len * 0.34;
                            return { bx, by, midX, midY, fx, fy };
                          }
                        );
                        const scaleHandles = [
                          {
                            key: 'e',
                            x: cScreen.x + rPx,
                            y: cScreen.y,
                            cursor: 'cursor-ew-resize',
                          },
                          {
                            key: 'w',
                            x: cScreen.x - rPx,
                            y: cScreen.y,
                            cursor: 'cursor-ew-resize',
                          },
                          {
                            key: 's',
                            x: cScreen.x,
                            y: cScreen.y + rPx,
                            cursor: 'cursor-ns-resize',
                          },
                          {
                            key: 'n',
                            x: cScreen.x,
                            y: cScreen.y - rPx,
                            cursor: 'cursor-ns-resize',
                          },
                        ];

                        return (
                          <g key={shape.id}>
                            <path
                              d={canopyD}
                              fill="rgba(22, 163, 74, 0.18)"
                              stroke={isSelected ? '#0F172A' : '#15803D'}
                              strokeWidth={isSelected ? 2.2 : 1.6}
                              strokeLinejoin="round"
                            />
                            {rPx > 14 && (
                              <g className="pointer-events-none">
                                <path
                                  d={innerCanopyD}
                                  fill="none"
                                  stroke="#166534"
                                  strokeOpacity={0.35}
                                  strokeWidth={1}
                                  strokeDasharray="4 3"
                                />
                                {branches.map((br, bi) => (
                                  <g key={`${shape.id}-br-${bi}`}>
                                    <line
                                      x1={cScreen.x}
                                      y1={cScreen.y}
                                      x2={br.bx}
                                      y2={br.by}
                                      stroke="#78350F"
                                      strokeOpacity={0.45}
                                      strokeWidth={Math.max(
                                        1,
                                        Math.min(2, rPx * 0.04)
                                      )}
                                      strokeLinecap="round"
                                    />
                                    <line
                                      x1={br.midX}
                                      y1={br.midY}
                                      x2={br.fx}
                                      y2={br.fy}
                                      stroke="#78350F"
                                      strokeOpacity={0.38}
                                      strokeWidth={Math.max(
                                        0.8,
                                        Math.min(1.5, rPx * 0.03)
                                      )}
                                      strokeLinecap="round"
                                    />
                                  </g>
                                ))}
                              </g>
                            )}

                            {/* Trunk dot */}
                            <circle
                              cx={cScreen.x}
                              cy={cScreen.y}
                              r={trunkR}
                              fill="#78350F"
                              stroke="#FFFFFF"
                              strokeWidth={1.2}
                              className="pointer-events-none"
                            />

                            {/* Crown diameter CAD annotation */}
                            {showDimensions && (() => {
                              const treeLabel = `Ø ${roundTo(shape.radius * 2, 1)} м`;
                              const boxW = Math.max(58, treeLabel.length * 6.8 + 14);
                              return (
                                <g className="pointer-events-none select-none">
                                  <line
                                    x1={cScreen.x - rPx}
                                    y1={cScreen.y}
                                    x2={cScreen.x + rPx}
                                    y2={cScreen.y}
                                    stroke="#14532D"
                                    strokeOpacity={0.45}
                                    strokeWidth={1}
                                    strokeDasharray="3 3"
                                  />
                                  <rect
                                    x={cScreen.x - boxW / 2}
                                    y={cScreen.y - rPx - 26}
                                    width={boxW}
                                    height={18}
                                    rx={3}
                                    fill="#FFFFFF"
                                    stroke="#86EFAC"
                                    strokeWidth={0.9}
                                  />
                                  <text
                                    x={cScreen.x}
                                    y={cScreen.y - rPx - 13.5}
                                    textAnchor="middle"
                                    fill="#14532D"
                                    fontSize={10.5}
                                    fontWeight={600}
                                    fontFamily="JetBrains Mono, monospace"
                                  >
                                    {treeLabel}
                                  </text>
                                </g>
                              );
                            })()}

                            {rPx > 20 && canvasRename?.shapeId !== shape.id && (
                              <text
                                x={cScreen.x}
                                y={cScreen.y - Math.max(11, rPx * 0.24)}
                                textAnchor="middle"
                                fill="#14532D"
                                stroke="#FFFFFF"
                                strokeWidth={3}
                                paintOrder="stroke"
                                strokeLinejoin="round"
                                fontSize={11}
                                fontWeight={600}
                                className={
                                  tool === 'select'
                                    ? 'cursor-text select-none'
                                    : 'pointer-events-none select-none'
                                }
                              >
                                {shape.name}
                                {tool === 'select' && (
                                  <title>
                                    Дважды кликните, чтобы переименовать
                                  </title>
                                )}
                              </text>
                            )}

                            {isSelected && tool === 'select' && (
                              <>
                                <circle
                                  cx={cScreen.x}
                                  cy={cScreen.y}
                                  r={rPx}
                                  fill="none"
                                  stroke="#0F172A"
                                  strokeWidth={1}
                                  strokeDasharray="4 3"
                                  className="pointer-events-none"
                                />
                                {scaleHandles.map((h) => (
                                  <g
                                    key={`${shape.id}-tree-h-${h.key}`}
                                    className={h.cursor}
                                    onPointerDown={(ev) => {
                                      if (ev.button !== 0) return;
                                      ev.stopPropagation();
                                      svgRef.current?.setPointerCapture(
                                        ev.pointerId
                                      );
                                      setDragState({
                                        mode: 'resize-tree',
                                        shapeId: shape.id,
                                      });
                                    }}
                                  >
                                    {isCoarsePointer && (
                                      <circle
                                        cx={h.x}
                                        cy={h.y}
                                        r={18}
                                        fill="transparent"
                                      />
                                    )}
                                    <circle
                                      cx={h.x}
                                      cy={h.y}
                                      r={5.5}
                                      fill="#FFFFFF"
                                      stroke="#0F172A"
                                      strokeWidth={2}
                                    >
                                      <title>
                                        Потяните, чтобы масштабировать крону дерева
                                      </title>
                                    </circle>
                                  </g>
                                ))}
                              </>
                            )}
                          </g>
                        );
                      }

                      // Polygon Shape (straight or quadratic curved edges)
                      const screenPts = shape.points.map(worldToScreen);
                      const pathD = polygonToSvgPath(
                        shape.points,
                        shape.edgeCurves,
                        worldToScreen
                      );

                      return (
                        <g key={shape.id}>
                          <path
                            d={pathD}
                            fill={fillBase}
                            stroke={strokeColor}
                            strokeWidth={isSelected ? 2.2 : 1.5}
                            strokeLinejoin="round"
                          />
                          <path
                            d={pathD}
                            fill={
                              isObstacle
                                ? 'url(#obstacle-hatch)'
                                : 'url(#lawn-hatch)'
                            }
                            className="pointer-events-none"
                          />
                          {renderShapeDimensions(
                            shape,
                            shape.points,
                            isObstacle
                          )}

                          <g className="select-none">
                            {canvasRename?.shapeId !== shape.id && (
                              <text
                                x={center.x}
                                y={center.y - 3}
                                textAnchor="middle"
                                fill={isObstacle ? '#334155' : '#14532D'}
                                fontSize={12}
                                fontWeight={600}
                                className={
                                  tool === 'select'
                                    ? 'cursor-text'
                                    : 'pointer-events-none'
                                }
                              >
                                {shape.name}
                                {tool === 'select' && (
                                  <title>
                                    Дважды кликните, чтобы переименовать
                                  </title>
                                )}
                              </text>
                            )}
                            <text
                              x={center.x}
                              y={center.y + 12}
                              textAnchor="middle"
                              fill={isObstacle ? '#475569' : '#15803D'}
                              fontSize={11}
                              fontFamily="JetBrains Mono, monospace"
                              fontWeight={600}
                              className="pointer-events-none"
                            >
                              {formatArea(area)}
                            </text>
                          </g>

                          {/* Interactive edges, curve handles, midpoint '+' & vertex handles when selected */}
                          {isSelected && tool === 'select' && (() => {
                            const canCurve = shapeSupportsCurves(shape);
                            return (
                              <>
                                {shape.points.map((pt, idx) => {
                                  const nextPt =
                                    shape.points[(idx + 1) % shape.points.length];
                                  const s1 = worldToScreen(pt);
                                  const s2 = worldToScreen(nextPt);
                                  const curvePt = canCurve
                                    ? (shape.edgeCurves?.[idx] ?? null)
                                    : null;
                                  const curved =
                                    canCurve &&
                                    isEdgeCurved(pt, curvePt, nextPt);
                                  const ctrlScreen = curvePt
                                    ? worldToScreen(
                                        getQuadraticControlPoint(
                                          pt,
                                          curvePt,
                                          nextPt
                                        )
                                      )
                                    : null;
                                  const edgePathD =
                                    curved && ctrlScreen
                                      ? `M ${s1.x} ${s1.y} Q ${ctrlScreen.x} ${ctrlScreen.y} ${s2.x} ${s2.y}`
                                      : `M ${s1.x} ${s1.y} L ${s2.x} ${s2.y}`;
                                  const midScreen = curvePt
                                    ? worldToScreen(curvePt)
                                    : {
                                        x: (s1.x + s2.x) / 2,
                                        y: (s1.y + s2.y) / 2,
                                      };
                                  const isDraggingThisCurve =
                                    canCurve &&
                                    dragState?.mode === 'move-curve' &&
                                    dragState.shapeId === shape.id &&
                                    dragState.edgeIndex === idx;

                                  return (
                                    <g key={`${shape.id}-edge-${idx}`}>
                                      {highlightedEdgeIdx === idx && (
                                        <path
                                          d={edgePathD}
                                          fill="none"
                                          stroke="#0284C7"
                                          strokeWidth={4}
                                          strokeLinecap="round"
                                          className="pointer-events-none"
                                        />
                                      )}
                                      <path
                                        d={edgePathD}
                                        fill="none"
                                        stroke="transparent"
                                        strokeWidth={14}
                                        className="cursor-copy"
                                        onContextMenu={(ev) => ev.preventDefault()}
                                        onPointerMove={(ev) => {
                                          if (dragState) return;
                                          const svgRect =
                                            svgRef.current?.getBoundingClientRect();
                                          if (!svgRect) return;
                                          const world = screenToWorldRaw(
                                            ev.clientX - svgRect.left,
                                            ev.clientY - svgRect.top
                                          );
                                          const targetPt =
                                            curved && curvePt
                                              ? curvePt
                                              : projectOnEdge(world, pt, nextPt);
                                          setHoveredEdgePoint({
                                            shapeId: shape.id,
                                            edgeIdx: idx,
                                            worldPt: targetPt,
                                          });
                                        }}
                                        onPointerLeave={() =>
                                          setHoveredEdgePoint((prev) =>
                                            prev?.shapeId === shape.id &&
                                            prev?.edgeIdx === idx
                                              ? null
                                              : prev
                                          )
                                        }
                                        onPointerDown={(ev) => {
                                          ev.stopPropagation();
                                          const svgRect =
                                            svgRef.current?.getBoundingClientRect();
                                          const world = svgRect
                                            ? screenToWorldRaw(
                                                ev.clientX - svgRect.left,
                                                ev.clientY - svgRect.top
                                              )
                                            : {
                                                x: (pt.x + nextPt.x) / 2,
                                                y: (pt.y + nextPt.y) / 2,
                                              };
                                          const projected = projectOnEdge(
                                            world,
                                            pt,
                                            nextPt
                                          );
                                          if (ev.button === 2) {
                                            if (canCurve) {
                                              handleStartEdgeCurve(
                                                shape.id,
                                                idx,
                                                curvePt ?? projected,
                                                ev.pointerId
                                              );
                                            }
                                            return;
                                          }
                                          if (ev.button !== 0) return;
                                          handleInsertVertexOnEdge(
                                            shape.id,
                                            idx,
                                            curved ? undefined : projected,
                                            true,
                                            ev.pointerId
                                          );
                                        }}
                                      />

                                      {/* Tangent guides while bending curve */}
                                      {isDraggingThisCurve && ctrlScreen && (
                                        <g className="pointer-events-none">
                                          <line
                                            x1={s1.x}
                                            y1={s1.y}
                                            x2={ctrlScreen.x}
                                            y2={ctrlScreen.y}
                                            stroke="#0284C7"
                                            strokeWidth={1}
                                            strokeDasharray="3 3"
                                            strokeOpacity={0.55}
                                          />
                                          <line
                                            x1={ctrlScreen.x}
                                            y1={ctrlScreen.y}
                                            x2={s2.x}
                                            y2={s2.y}
                                            stroke="#0284C7"
                                            strokeWidth={1}
                                            strokeDasharray="3 3"
                                            strokeOpacity={0.55}
                                          />
                                        </g>
                                      )}

                                      {/* Curve handle if edge has an active curve point, else midpoint '+' handle */}
                                      {curvePt ? (
                                        <g
                                          className="cursor-grab active:cursor-grabbing"
                                          onContextMenu={(ev) =>
                                            ev.preventDefault()
                                          }
                                          onPointerDown={(ev) => {
                                            ev.stopPropagation();
                                            svgRef.current?.setPointerCapture(
                                              ev.pointerId
                                            );
                                            setDragState({
                                              mode: 'move-curve',
                                              shapeId: shape.id,
                                              edgeIndex: idx,
                                            });
                                          }}
                                          onDoubleClick={(ev) => {
                                            ev.stopPropagation();
                                            handleClearEdgeCurve(shape.id, idx);
                                          }}
                                        >
                                          <title>
                                            Потяните, чтобы изогнуть линию · Двойной клик — выпрямить
                                          </title>
                                          {isCoarsePointer && (
                                            <circle
                                              cx={midScreen.x}
                                              cy={midScreen.y}
                                              r={18}
                                              fill="transparent"
                                            />
                                          )}
                                          <circle
                                            cx={midScreen.x}
                                            cy={midScreen.y}
                                            r={6.5}
                                            fill="#0284C7"
                                            stroke="#FFFFFF"
                                            strokeWidth={2}
                                          />
                                        </g>
                                      ) : (
                                        distance(s1, s2) >= 30 && (
                                          <g
                                            className="cursor-pointer opacity-75 hover:opacity-100"
                                            onPointerDown={(ev) => {
                                              if (ev.button !== 0) return;
                                              ev.stopPropagation();
                                              handleInsertVertexOnEdge(
                                                shape.id,
                                                idx,
                                                undefined,
                                                true,
                                                ev.pointerId
                                              );
                                            }}
                                          >
                                          <circle
                                            cx={midScreen.x}
                                            cy={midScreen.y}
                                            r={6}
                                            fill="#FFFFFF"
                                            stroke={
                                              isObstacle ? '#334155' : '#15803D'
                                            }
                                            strokeWidth={1.2}
                                          />
                                          <text
                                            x={midScreen.x}
                                            y={midScreen.y + 3.5}
                                            textAnchor="middle"
                                            fill={
                                              isObstacle ? '#334155' : '#15803D'
                                            }
                                            fontSize={10}
                                            fontWeight={700}
                                          >
                                            +
                                          </text>
                                        </g>
                                      )
                                    )}
                                  </g>
                                );
                              })}

                              {hoveredEdgePoint?.shapeId === shape.id &&
                                !dragState && (() => {
                                  const hp = worldToScreen(
                                    hoveredEdgePoint.worldPt
                                  );
                                  return (
                                    <circle
                                      cx={hp.x}
                                      cy={hp.y}
                                      r={5.5}
                                      fill={isObstacle ? '#334155' : '#15803D'}
                                      stroke="#FFFFFF"
                                      strokeWidth={1.8}
                                      className="pointer-events-none"
                                    />
                                  );
                                })()}

                              {screenPts.map((sc, idx) => (
                                <g
                                  key={`${shape.id}-v-${idx}`}
                                  className="cursor-move"
                                  onPointerDown={(ev) => {
                                    if (ev.button !== 0) return;
                                    ev.stopPropagation();
                                    svgRef.current?.setPointerCapture(
                                      ev.pointerId
                                    );
                                    setDragState({
                                      mode: 'move-vertex',
                                      shapeId: shape.id,
                                      vertexIndex: idx,
                                    });
                                  }}
                                  onDoubleClick={(ev) => {
                                    ev.stopPropagation();
                                    handleRemovePolygonVertex(shape.id, idx);
                                  }}
                                >
                                  {isCoarsePointer && (
                                    <circle
                                      cx={sc.x}
                                      cy={sc.y}
                                      r={18}
                                      fill="transparent"
                                    />
                                  )}
                                  <circle
                                    cx={sc.x}
                                    cy={sc.y}
                                    r={5.5}
                                    fill="#FFFFFF"
                                    stroke="#0F172A"
                                    strokeWidth={2}
                                  />
                                </g>
                              ))}
                              </>
                            );
                          })()}
                        </g>
                      );
                    })}

                  {/* Automatic Sprinkler Preview Overlay */}
                  {showSprinklers && (
                    <g className="pointer-events-none">
                      {summary.sprinklers.map((sp: SprinklerHead) => {
                        const sc = worldToScreen({ x: sp.x, y: sp.y });
                        const rPx = sp.radius * pxPerMeter;
                        const span = Math.abs(sp.endAngle - sp.startAngle);
                        const arcPath = describeSprinklerSector(
                          sc.x,
                          sc.y,
                          rPx,
                          sp.startAngle,
                          sp.endAngle
                        );
                        return (
                          <g key={sp.id}>
                            {span >= 359 ? (
                              <circle
                                cx={sc.x}
                                cy={sc.y}
                                r={rPx}
                                fill="rgba(2, 132, 199, 0.09)"
                                stroke="rgba(2, 132, 199, 0.45)"
                                strokeWidth={1}
                                strokeDasharray="3 3"
                              />
                            ) : (
                              <path
                                d={arcPath}
                                fill="rgba(2, 132, 199, 0.1)"
                                stroke="rgba(2, 132, 199, 0.45)"
                                strokeWidth={1}
                                strokeDasharray="3 3"
                              />
                            )}
                            <circle
                              cx={sc.x}
                              cy={sc.y}
                              r={3.5}
                              fill="#0284C7"
                              stroke="#FFFFFF"
                              strokeWidth={1.2}
                            />
                          </g>
                        );
                      })}
                    </g>
                  )}

                  {/* Active Rubber-band Drawing Previews */}
                  {dragState?.mode === 'draw-rect' && (() => {
                    const x1 = Math.min(
                      dragState.startWorld.x,
                      dragState.currentWorld.x
                    );
                    const y1 = Math.min(
                      dragState.startWorld.y,
                      dragState.currentWorld.y
                    );
                    const w = Math.abs(
                      dragState.currentWorld.x - dragState.startWorld.x
                    );
                    const h = Math.abs(
                      dragState.currentWorld.y - dragState.startWorld.y
                    );
                    const tl = worldToScreen({ x: x1, y: y1 });
                    const wPx = w * pxPerMeter;
                    const hPx = h * pxPerMeter;
                    const isObs = dragState.zoneType === 'obstacle';

                    return (
                      <g className="pointer-events-none">
                        <rect
                          x={tl.x}
                          y={tl.y}
                          width={wPx}
                          height={hPx}
                          fill={
                            isObs
                              ? 'rgba(71, 85, 105, 0.18)'
                              : 'rgba(21, 128, 61, 0.18)'
                          }
                          stroke={isObs ? '#334155' : '#15803D'}
                          strokeWidth={2}
                          strokeDasharray="5 3"
                        />
                        {w >= 0.3 && (() => {
                          const wLabel = formatMeters(w);
                          const boxW = Math.max(52, wLabel.length * 7 + 12);
                          return (
                            <g transform={`translate(${tl.x + wPx / 2}, ${tl.y - 14})`}>
                              <rect
                                x={-boxW / 2}
                                y={-9}
                                width={boxW}
                                height={18}
                                rx={3}
                                fill="#141C18"
                              />
                              <text
                                x={0}
                                y={3.5}
                                textAnchor="middle"
                                fill="#FFFFFF"
                                fontSize={10.5}
                                fontFamily="JetBrains Mono, monospace"
                              >
                                {wLabel}
                              </text>
                            </g>
                          );
                        })()}
                        {h >= 0.3 && (() => {
                          const hLabel = formatMeters(h);
                          const boxW = Math.max(48, hLabel.length * 7 + 12);
                          return (
                            <g
                              transform={`translate(${tl.x + wPx + boxW / 2 + 8}, ${tl.y + hPx / 2})`}
                            >
                              <rect
                                x={-boxW / 2}
                                y={-9}
                                width={boxW}
                                height={18}
                                rx={3}
                                fill="#141C18"
                              />
                              <text
                                x={0}
                                y={3.5}
                                textAnchor="middle"
                                fill="#FFFFFF"
                                fontSize={10.5}
                                fontFamily="JetBrains Mono, monospace"
                              >
                                {hLabel}
                              </text>
                            </g>
                          );
                        })()}
                        {wPx > 60 && hPx > 32 && (
                          <text
                            x={tl.x + wPx / 2}
                            y={tl.y + hPx / 2 + 4}
                            textAnchor="middle"
                            fill="#141C18"
                            fontSize={12}
                            fontWeight={700}
                            fontFamily="JetBrains Mono, monospace"
                          >
                            {formatArea(w * h)}
                          </text>
                        )}
                      </g>
                    );
                  })()}

                  {dragState?.mode === 'draw-circle' && (() => {
                    const cScreen = worldToScreen(dragState.centerWorld);
                    const r = distance(
                      dragState.centerWorld,
                      dragState.currentWorld
                    );
                    const rPx = r * pxPerMeter;
                    const endScreen = worldToScreen(dragState.currentWorld);
                    const rLabel = `R ${formatMeters(r)}`;
                    const boxW = Math.max(60, rLabel.length * 7 + 14);
                    return (
                      <g className="pointer-events-none">
                        <circle
                          cx={cScreen.x}
                          cy={cScreen.y}
                          r={rPx}
                          fill="rgba(21, 128, 61, 0.16)"
                          stroke="#15803D"
                          strokeWidth={2}
                          strokeDasharray="5 3"
                        />
                        <line
                          x1={cScreen.x}
                          y1={cScreen.y}
                          x2={endScreen.x}
                          y2={endScreen.y}
                          stroke="#141C18"
                          strokeWidth={1.5}
                        />
                        <g
                          transform={`translate(${(cScreen.x + endScreen.x) / 2}, ${(cScreen.y + endScreen.y) / 2 - 14})`}
                        >
                          <rect
                            x={-boxW / 2}
                            y={-9}
                            width={boxW}
                            height={18}
                            rx={3}
                            fill="#141C18"
                          />
                          <text
                            x={0}
                            y={3.5}
                            textAnchor="middle"
                            fill="#FFFFFF"
                            fontSize={10.5}
                            fontFamily="JetBrains Mono, monospace"
                          >
                            {rLabel}
                          </text>
                        </g>
                      </g>
                    );
                  })()}

                  {dragState?.mode === 'draw-tree' && (() => {
                    const cScreen = worldToScreen(dragState.centerWorld);
                    const draggedR = distance(
                      dragState.centerWorld,
                      dragState.currentWorld
                    );
                    const r = draggedR < 0.35 ? 2 : draggedR;
                    const rPx = r * pxPerMeter;
                    const canopyD = buildTreeCanopyPath(
                      cScreen.x,
                      cScreen.y,
                      rPx
                    );
                    const dLabel = `Крона Ø ${formatMeters(r * 2)}`;
                    const boxW = Math.max(76, dLabel.length * 6.8 + 14);
                    return (
                      <g className="pointer-events-none">
                        <path
                          d={canopyD}
                          fill="rgba(22, 163, 74, 0.2)"
                          stroke="#15803D"
                          strokeWidth={2}
                          strokeDasharray="5 3"
                        />
                        <circle
                          cx={cScreen.x}
                          cy={cScreen.y}
                          r={Math.max(3, Math.min(6, rPx * 0.12))}
                          fill="#78350F"
                          stroke="#FFFFFF"
                          strokeWidth={1.2}
                        />
                        <g
                          transform={`translate(${cScreen.x}, ${cScreen.y - rPx - 16})`}
                        >
                          <rect
                            x={-boxW / 2}
                            y={-9}
                            width={boxW}
                            height={18}
                            rx={3}
                            fill="#141C18"
                          />
                          <text
                            x={0}
                            y={3.5}
                            textAnchor="middle"
                            fill="#FFFFFF"
                            fontSize={10.5}
                            fontFamily="JetBrains Mono, monospace"
                          >
                            {dLabel}
                          </text>
                        </g>
                      </g>
                    );
                  })()}

                  {/* Active Polygon Drawing Preview */}
                  {polyPoints.length > 0 && (() => {
                    const screenPoly = polyPoints.map(worldToScreen);
                    const lastWorld = polyPoints[polyPoints.length - 1];
                    const lastScreen = screenPoly[screenPoly.length - 1];
                    const cursorScreen = cursorWorld
                      ? worldToScreen(cursorWorld)
                      : null;
                    const firstScreen = screenPoly[0];
                    const closeHover =
                      polyPoints.length >= 3 &&
                      cursorScreen &&
                      distance(cursorScreen, firstScreen) < 16;

                    const polyStroke =
                      tool === 'obstacle_poly' ? '#334155' : '#15803D';

                    return (
                      <g className="pointer-events-none">
                        <polyline
                          points={screenPoly.map((p) => `${p.x},${p.y}`).join(' ')}
                          fill="none"
                          stroke={polyStroke}
                          strokeWidth={2}
                        />
                        {/* Completed segment labels */}
                        {polyPoints.slice(0, -1).map((p1, idx) => {
                          const p2 = polyPoints[idx + 1];
                          const s1 = worldToScreen(p1);
                          const s2 = worldToScreen(p2);
                          const segLabel = formatMeters(distance(p1, p2));
                          const boxW = Math.max(44, segLabel.length * 6.5 + 10);
                          return (
                            <g
                              key={`poly-seg-${idx}`}
                              transform={`translate(${(s1.x + s2.x) / 2}, ${(s1.y + s2.y) / 2 - 10})`}
                            >
                              <rect
                                x={-boxW / 2}
                                y={-8}
                                width={boxW}
                                height={16}
                                rx={3}
                                fill="#FFFFFF"
                                stroke={polyStroke}
                                strokeWidth={0.8}
                              />
                              <text
                                x={0}
                                y={3}
                                textAnchor="middle"
                                fill="#141C18"
                                fontSize={10}
                                fontFamily="JetBrains Mono, monospace"
                                fontWeight={600}
                              >
                                {segLabel}
                              </text>
                            </g>
                          );
                        })}

                        {/* Live segment to cursor */}
                        {cursorWorld && cursorScreen && (() => {
                          const liveLabel = formatMeters(
                            distance(lastWorld, cursorWorld)
                          );
                          const boxW = Math.max(50, liveLabel.length * 7 + 12);
                          return (
                            <>
                              <line
                                x1={lastScreen.x}
                                y1={lastScreen.y}
                                x2={cursorScreen.x}
                                y2={cursorScreen.y}
                                stroke={polyStroke}
                                strokeWidth={1.6}
                                strokeDasharray="5 3"
                              />
                              <g
                                transform={`translate(${(lastScreen.x + cursorScreen.x) / 2}, ${(lastScreen.y + cursorScreen.y) / 2 - 12})`}
                              >
                                <rect
                                  x={-boxW / 2}
                                  y={-9}
                                  width={boxW}
                                  height={18}
                                  rx={3}
                                  fill="#141C18"
                                />
                                <text
                                  x={0}
                                  y={3.5}
                                  textAnchor="middle"
                                  fill="#FFFFFF"
                                  fontSize={10.5}
                                  fontFamily="JetBrains Mono, monospace"
                                >
                                  {liveLabel}
                                </text>
                              </g>
                            </>
                          );
                        })()}

                        {screenPoly.map((p, idx) => (
                          <circle
                            key={`poly-v-${idx}`}
                            cx={p.x}
                            cy={p.y}
                            r={idx === 0 && closeHover ? 8 : 4.5}
                            fill={idx === 0 ? polyStroke : '#FFFFFF'}
                            stroke="#141C18"
                            strokeWidth={1.5}
                          />
                        ))}
                      </g>
                    );
                  })()}

                  {/* Architectural Top & Left Metric Rulers */}
                  <g className="pointer-events-none select-none">
                    {/* Top Ruler Strip */}
                    <rect
                      x={0}
                      y={0}
                      width={canvasSize.width}
                      height={rulerOffset}
                      fill="#F7F8F6"
                    />
                    <line
                      x1={0}
                      y1={rulerOffset}
                      x2={canvasSize.width}
                      y2={rulerOffset}
                      stroke="#DCE2D8"
                      strokeWidth={1}
                    />
                    {verticalTicks
                      .filter((x) => {
                        const mod = Math.abs(x % majorStepMeters);
                        return (
                          mod < 0.01 || Math.abs(mod - majorStepMeters) < 0.01
                        );
                      })
                      .map((x) => {
                        const sx = origin.x + x * pxPerMeter;
                        if (sx < rulerOffset || sx > canvasSize.width - 14) {
                          return null;
                        }
                        return (
                          <g key={`rx-${x}`}>
                            <line
                              x1={sx}
                              y1={rulerOffset - 6}
                              x2={sx}
                              y2={rulerOffset}
                              stroke="#64748B"
                              strokeWidth={1}
                            />
                            <text
                              x={sx + 3}
                              y={17}
                              fill="#4A5850"
                              fontSize={10}
                              fontFamily="JetBrains Mono, monospace"
                            >
                              {x}м
                            </text>
                          </g>
                        );
                      })}

                    {/* Left Ruler Strip */}
                    <rect
                      x={0}
                      y={rulerOffset}
                      width={rulerOffset}
                      height={canvasSize.height - rulerOffset}
                      fill="#F7F8F6"
                    />
                    <line
                      x1={rulerOffset}
                      y1={0}
                      x2={rulerOffset}
                      y2={canvasSize.height}
                      stroke="#DCE2D8"
                      strokeWidth={1}
                    />
                    {horizontalTicks
                      .filter((y) => {
                        const mod = Math.abs(y % majorStepMeters);
                        return (
                          mod < 0.01 || Math.abs(mod - majorStepMeters) < 0.01
                        );
                      })
                      .map((y) => {
                        const sy = origin.y + y * pxPerMeter;
                        if (sy < rulerOffset + 8 || sy > canvasSize.height - 6) {
                          return null;
                        }
                        return (
                          <g key={`ry-${y}`}>
                            <line
                              x1={rulerOffset - 6}
                              y1={sy}
                              x2={rulerOffset}
                              y2={sy}
                              stroke="#64748B"
                              strokeWidth={1}
                            />
                            <text
                              x={14}
                              y={sy + 3}
                              textAnchor="middle"
                              fill="#4A5850"
                              fontSize={10}
                              fontFamily="JetBrains Mono, monospace"
                            >
                              {y}
                            </text>
                          </g>
                        );
                      })}
                    <rect
                      x={0}
                      y={0}
                      width={rulerOffset}
                      height={rulerOffset}
                      fill="#EEF1EC"
                    />
                    <text
                      x={rulerOffset / 2}
                      y={17}
                      textAnchor="middle"
                      fill="#4A5850"
                      fontSize={9.5}
                      fontFamily="JetBrains Mono, monospace"
                    >
                      м
                    </text>
                  </g>
                </svg>

                {/* Inline Canvas Object Rename Overlay */}
                {canvasRename && (() => {
                  const target = shapes.find((s) => s.id === canvasRename.shapeId);
                  if (!target) return null;
                  const screenCenter = worldToScreen(shapeCenter(target));
                  const clampedLeft = Math.max(
                    rulerOffset + 86,
                    Math.min(canvasSize.width - 86, screenCenter.x)
                  );
                  const clampedTop = Math.max(
                    rulerOffset + 22,
                    Math.min(canvasSize.height - 26, screenCenter.y - 8)
                  );
                  return (
                    <input
                      type="text"
                      autoFocus
                      maxLength={60}
                      aria-label="Новое название объекта"
                      value={canvasRename.value}
                      onFocus={(e) => e.currentTarget.select()}
                      onPointerDown={(e) => e.stopPropagation()}
                      onChange={(e) => {
                        const val = e.target.value;
                        setCanvasRename((prev) =>
                          prev ? { ...prev, value: val } : null
                        );
                        previewShapeName(canvasRename.shapeId, val);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          commitShapeName(
                            canvasRename.shapeId,
                            canvasRename.value,
                            canvasRename.originalName
                          );
                          setCanvasRename(null);
                        } else if (e.key === 'Escape') {
                          e.preventDefault();
                          previewShapeName(
                            canvasRename.shapeId,
                            canvasRename.originalName
                          );
                          setCanvasRename(null);
                        }
                      }}
                      onBlur={() => {
                        commitShapeName(
                          canvasRename.shapeId,
                          canvasRename.value,
                          canvasRename.originalName
                        );
                        setCanvasRename(null);
                      }}
                      style={{
                        left: `${clampedLeft}px`,
                        top: `${clampedTop}px`,
                        transform: 'translate(-50%, -50%)',
                      }}
                      className="absolute z-20 w-44 px-2.5 py-1 text-xs font-semibold text-center rounded-md border-2 border-[#15803D] bg-white text-[#141C18] shadow-md focus:outline-none"
                    />
                  );
                })()}

                {/* Bottom-Left Zoom & Field Size Controls (up to 100x100m) */}
                <div className="absolute bottom-2 left-2 right-2 sm:bottom-3 sm:left-10 sm:right-auto flex flex-wrap items-center gap-1.5 sm:gap-2 bg-white/95 backdrop-blur-sm border border-[#DCE2D8] rounded-lg px-2 sm:px-2.5 py-1.5 text-xs">
                  <button
                    type="button"
                    onClick={() =>
                      setZoom((z) => Math.max(0.5, roundTo(z - 0.2, 2)))
                    }
                    title="Уменьшить масштаб"
                    className="p-1 rounded hover:bg-[#EEF1EC] text-[#2F3B34] cursor-pointer"
                  >
                    <ZoomOut className="w-3.5 h-3.5" />
                  </button>
                  <span className="font-mono-tech text-[11px] text-[#141C18] min-w-[42px] text-center">
                    {Math.round(zoom * 100)}%
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setZoom((z) => Math.min(5.0, roundTo(z + 0.2, 2)))
                    }
                    title="Увеличить масштаб"
                    className="p-1 rounded hover:bg-[#EEF1EC] text-[#2F3B34] cursor-pointer"
                  >
                    <ZoomIn className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setZoom(1);
                      setPan({ x: 0, y: 0 });
                    }}
                    title="Вписать участок в экран"
                    className="p-1 rounded hover:bg-[#EEF1EC] text-[#2F3B34] cursor-pointer"
                  >
                    <Maximize2 className="w-3.5 h-3.5" />
                  </button>

                  <div className="h-4 w-px bg-[#DCE2D8]" />

                  <div className="flex flex-wrap items-center gap-1.5 text-[#57665E]">
                    <span>Поле:</span>
                    <select
                      value={
                        [
                          '24x16',
                          '28x18',
                          '36x24',
                          '50x35',
                          '75x50',
                          '100x70',
                          '100x100',
                        ].includes(`${fieldSize.width}x${fieldSize.height}`)
                          ? `${fieldSize.width}x${fieldSize.height}`
                          : 'custom'
                      }
                      onChange={(e) => {
                        if (e.target.value === 'custom') return;
                        const [w, h] = e.target.value.split('x').map(Number);
                        onChangeFieldSize({ width: w, height: h });
                        if (w >= 60 && snapStep > 0 && snapStep < 1) {
                          setSnapStep(1);
                        }
                        setZoom(1);
                        setPan({ x: 0, y: 0 });
                      }}
                      className="bg-transparent font-mono-tech text-xs text-[#141C18] focus:outline-none cursor-pointer"
                    >
                      <option value="24x16">24 × 16 м</option>
                      <option value="28x18">28 × 18 м</option>
                      <option value="36x24">36 × 24 м</option>
                      <option value="50x35">50 × 35 м</option>
                      <option value="75x50">75 × 50 м</option>
                      <option value="100x70">100 × 70 м</option>
                      <option value="100x100">100 × 100 м</option>
                      <option value="custom">Свой размер</option>
                    </select>

                    <div className="flex items-center gap-1">
                      <input
                        type="number"
                        min={MIN_FIELD_METERS}
                        max={MAX_FIELD_METERS}
                        aria-label="Ширина поля в метрах"
                        value={fieldSize.width}
                        onChange={(e) => {
                          const w = Math.max(
                            MIN_FIELD_METERS,
                            Math.min(
                              MAX_FIELD_METERS,
                              Number(e.target.value) || MIN_FIELD_METERS
                            )
                          );
                          onChangeFieldSize({ ...fieldSize, width: w });
                          setZoom(1);
                          setPan({ x: 0, y: 0 });
                        }}
                        className="w-12 px-1 py-0.5 text-center font-mono-tech text-[11px] border border-[#DCE2D8] rounded bg-[#F9FAF8] text-[#141C18]"
                      />
                      <span>×</span>
                      <input
                        type="number"
                        min={MIN_FIELD_METERS}
                        max={MAX_FIELD_METERS}
                        aria-label="Длина поля в метрах"
                        value={fieldSize.height}
                        onChange={(e) => {
                          const h = Math.max(
                            MIN_FIELD_METERS,
                            Math.min(
                              MAX_FIELD_METERS,
                              Number(e.target.value) || MIN_FIELD_METERS
                            )
                          );
                          onChangeFieldSize({ ...fieldSize, height: h });
                          setZoom(1);
                          setPan({ x: 0, y: 0 });
                        }}
                        className="w-12 px-1 py-0.5 text-center font-mono-tech text-[11px] border border-[#DCE2D8] rounded bg-[#F9FAF8] text-[#141C18]"
                      />
                      <span>м</span>
                    </div>
                  </div>
                </div>

                {/* Empty Canvas Callout */}
                {shapes.length === 0 && polyPoints.length === 0 && (
                  <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-6">
                    <div className="bg-white/95 border border-[#DCE2D8] rounded-xl px-6 py-5 max-w-sm text-center">
                      <p className="font-display font-semibold text-[#141C18] mb-1.5">
                        Холст свободен
                      </p>
                      <p className="text-xs text-[#57665E] leading-relaxed">
                        Выберите «Прямоугольник», «Многоугольник» или «Круг» на
                        верхней панели и начертите контур вашего газона.
                      </p>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Right Engineering Inspector & Summary */}
            <aside
              className={`min-w-0 flex flex-col justify-between bg-[#F9FAF8] ${
                isExpanded
                  ? `${
                      mobileInspectorOpen ? 'flex max-h-[45vh]' : 'hidden'
                    } lg:flex lg:max-h-none min-h-0 overflow-y-auto border-t lg:border-t-0 border-[#DCE2D8]`
                  : ''
              }`}
            >
              <div className="p-5 space-y-6">
                {/* Total Summary Metrics */}
                <div>
                  <h3 className="text-xs font-semibold tracking-wide text-[#4A5850] mb-3">
                    Параметры участка
                  </h3>

                  <div className="grid grid-cols-2 gap-3">
                    <div className="bg-white border border-[#DCE2D8] rounded-lg p-3">
                      <div className="text-[11px] text-[#57665E]">
                        Чистый газон
                      </div>
                      <div className="font-mono-tech text-lg font-bold text-[#15803D] mt-0.5">
                        {summary.netLawnArea} м²
                      </div>
                      <div className="font-mono-tech text-[11px] text-[#57665E]">
                        {roundTo(summary.netLawnArea / 100, 2)} сот.
                      </div>
                    </div>

                    <div className="bg-white border border-[#DCE2D8] rounded-lg p-3">
                      <div className="text-[11px] text-[#57665E]">
                        Периметр полива
                      </div>
                      <div className="font-mono-tech text-lg font-bold text-[#141C18] mt-0.5">
                        {summary.totalPerimeter} м
                      </div>
                      <div className="font-mono-tech text-[11px] text-[#57665E]">
                        Препятствия: {summary.obstacleArea} м²
                      </div>
                    </div>
                  </div>

                  <div className="mt-3 bg-white border border-[#DCE2D8] rounded-lg p-3.5 space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-[#57665E]">
                        Дождевателей (ориент.)
                      </span>
                      <span className="font-mono-tech font-semibold text-[#0369A1]">
                        {summary.sprinklers.length} шт.
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-[#57665E]">Зон полива</span>
                      <span className="font-mono-tech font-semibold text-[#141C18]">
                        {summary.zonesCount}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-[#57665E]">Расход воды</span>
                      <span className="font-mono-tech font-semibold text-[#141C18]">
                        {summary.flowRateM3h} м³/ч
                      </span>
                    </div>
                  </div>
                </div>

                {/* Objects on Plan List (Select & Quick Rename) */}
                {shapes.length > 0 && (
                  <div className="pt-5 border-t border-[#DCE2D8]">
                    <div className="flex items-center justify-between mb-2.5">
                      <h3 className="text-xs font-semibold tracking-wide text-[#4A5850]">
                        Объекты на плане ({shapes.length})
                      </h3>
                    </div>
                    <div className="bg-white border border-[#DCE2D8] rounded-lg divide-y divide-[#EEF1EC] max-h-44 overflow-y-auto">
                      {shapes.map((shape) => {
                        const isSelectedRow = shape.id === selectedId;
                        const isObstacleRow = shape.zoneType === 'obstacle';
                        const isTreeRow = shape.zoneType === 'tree';
                        const isEditingRow = listRename?.shapeId === shape.id;

                        return (
                          <div
                            key={shape.id}
                            onClick={() => {
                              if (isEditingRow) return;
                              setSelectedId(shape.id);
                              setTool('select');
                            }}
                            onDoubleClick={(e) => {
                              if (isEditingRow) return;
                              e.stopPropagation();
                              setSelectedId(shape.id);
                              setTool('select');
                              setListRename({
                                shapeId: shape.id,
                                value: shape.name,
                                originalName: shape.name,
                              });
                            }}
                            className={`flex items-center justify-between gap-2 px-3 py-2 text-xs transition-colors cursor-pointer ${
                              isSelectedRow
                                ? isObstacleRow
                                  ? 'bg-[#EEF1EC]'
                                  : 'bg-[#EEF7F1]'
                                : 'hover:bg-[#F7F8F6]'
                            }`}
                          >
                            <div className="flex items-center gap-2 min-w-0 flex-1">
                              {isTreeRow ? (
                                <TreeDeciduous className="w-3.5 h-3.5 text-[#15803D] shrink-0" />
                              ) : (
                                <span
                                  className={`w-2.5 h-2.5 rounded-xs shrink-0 ${
                                    isObstacleRow
                                      ? 'bg-[#334155]'
                                      : 'bg-[#15803D]'
                                  }`}
                                />
                              )}
                              {isEditingRow ? (
                                <input
                                  type="text"
                                  autoFocus
                                  maxLength={60}
                                  aria-label="Редактировать название объекта"
                                  value={listRename.value}
                                  onClick={(e) => e.stopPropagation()}
                                  onFocus={(e) => e.currentTarget.select()}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    setListRename((prev) =>
                                      prev ? { ...prev, value: val } : null
                                    );
                                    previewShapeName(shape.id, val);
                                  }}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      e.preventDefault();
                                      commitShapeName(
                                        shape.id,
                                        listRename.value,
                                        listRename.originalName
                                      );
                                      setListRename(null);
                                    } else if (e.key === 'Escape') {
                                      e.preventDefault();
                                      previewShapeName(
                                        shape.id,
                                        listRename.originalName
                                      );
                                      setListRename(null);
                                    }
                                  }}
                                  onBlur={() => {
                                    commitShapeName(
                                      shape.id,
                                      listRename.value,
                                      listRename.originalName
                                    );
                                    setListRename(null);
                                  }}
                                  className="w-full px-1.5 py-0.5 text-xs font-medium rounded border border-[#15803D] bg-white text-[#141C18] focus:outline-none"
                                />
                              ) : (
                                <span
                                  onDoubleClick={(e) => {
                                    e.stopPropagation();
                                    setSelectedId(shape.id);
                                    setTool('select');
                                    setListRename({
                                      shapeId: shape.id,
                                      value: shape.name,
                                      originalName: shape.name,
                                    });
                                  }}
                                  title="Двойной клик для переименования"
                                  className="font-medium text-[#141C18] truncate"
                                >
                                  {shape.name}
                                </span>
                              )}
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                              <span className="font-mono-tech text-[11px] text-[#57665E]">
                                {shape.kind === 'tree'
                                  ? `Ø ${formatMeters(shape.radius * 2)}`
                                  : formatArea(
                                      shapeAreaDetails.get(shape.id)?.net ??
                                        shapeArea(shape)
                                    )}
                              </span>
                              {!isEditingRow && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setSelectedId(shape.id);
                                    setTool('select');
                                    setListRename({
                                      shapeId: shape.id,
                                      value: shape.name,
                                      originalName: shape.name,
                                    });
                                  }}
                                  title="Редактировать название объекта"
                                  aria-label={`Переименовать ${shape.name}`}
                                  className="p-1 rounded text-[#57665E] hover:text-[#141C18] hover:bg-white/80 cursor-pointer"
                                >
                                  <Pencil className="w-3 h-3" />
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Selected Shape Exact Dimension & Name Editor */}
                <div className="pt-5 border-t border-[#DCE2D8]">
                  <div className="flex items-center justify-between mb-3">
                    <h3 className="text-xs font-semibold tracking-wide text-[#4A5850]">
                      Выбранный объект
                    </h3>
                    {selectedShape && (
                      <button
                        type="button"
                        onClick={handleDeleteSelected}
                        className="inline-flex items-center gap-1 text-xs text-[#991B1B] hover:underline cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Удалить</span>
                      </button>
                    )}
                  </div>

                  {!selectedShape ? (
                    <p className="text-xs text-[#57665E] leading-relaxed bg-white border border-[#DCE2D8] rounded-lg p-3.5">
                      Кликните по любому объекту на чертеже или в списке выше,
                      чтобы переименовать его, изменить размеры или добавить точки.
                    </p>
                  ) : (
                    <div className="bg-white border border-[#DCE2D8] rounded-lg p-3.5 space-y-3">
                      <div>
                        <label
                          htmlFor="selected-object-name"
                          className="flex items-center gap-1.5 text-[11px] font-medium text-[#57665E] mb-1"
                        >
                          <Pencil className="w-3 h-3" />
                          <span>Название объекта</span>
                        </label>
                        <input
                          id="selected-object-name"
                          type="text"
                          maxLength={60}
                          placeholder="Например: Газон у дома, Терраса"
                          value={inspectorNameDraft}
                          onChange={(e) => {
                            const val = e.target.value;
                            setInspectorNameDraft(val);
                            previewShapeName(selectedShape.id, val);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              const originName =
                                inspectorNameOriginRef.current?.shapeId ===
                                selectedShape.id
                                  ? inspectorNameOriginRef.current.name
                                  : selectedShape.name;
                              const committed = commitShapeName(
                                selectedShape.id,
                                inspectorNameDraft,
                                originName
                              );
                              setInspectorNameDraft(committed);
                              inspectorNameOriginRef.current = {
                                shapeId: selectedShape.id,
                                name: committed,
                              };
                              e.currentTarget.blur();
                            } else if (e.key === 'Escape') {
                              e.preventDefault();
                              const originName =
                                inspectorNameOriginRef.current?.shapeId ===
                                selectedShape.id
                                  ? inspectorNameOriginRef.current.name
                                  : selectedShape.name;
                              setInspectorNameDraft(originName);
                              previewShapeName(selectedShape.id, originName);
                              e.currentTarget.blur();
                            }
                          }}
                          onBlur={() => {
                            const originName =
                              inspectorNameOriginRef.current?.shapeId ===
                              selectedShape.id
                                ? inspectorNameOriginRef.current.name
                                : selectedShape.name;
                            const committed = commitShapeName(
                              selectedShape.id,
                              inspectorNameDraft,
                              originName
                            );
                            setInspectorNameDraft(committed);
                            inspectorNameOriginRef.current = {
                              shapeId: selectedShape.id,
                              name: committed,
                            };
                          }}
                          className="w-full px-2.5 py-1.5 text-xs font-medium rounded border border-[#DCE2D8] text-[#141C18] focus:outline-none focus:border-[#15803D]"
                        />
                      </div>

                      {selectedShape.kind !== 'tree' && (
                        <div className="grid grid-cols-3 gap-1 p-1 bg-[#F7F8F6] rounded-md">
                          <button
                            type="button"
                            onClick={() =>
                              updateSelectedShape((s) =>
                                s.kind === 'tree'
                                  ? s
                                  : {
                                      ...s,
                                      zoneType: 'lawn',
                                      obstacleKind: undefined,
                                    }
                              )
                            }
                            className={`py-1.5 text-xs font-medium rounded transition-colors cursor-pointer ${
                              selectedShape.zoneType === 'lawn'
                                ? 'bg-white text-[#15803D] shadow-xs'
                                : 'text-[#57665E]'
                            }`}
                          >
                            Газон
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              updateSelectedShape((s) =>
                                s.kind === 'tree'
                                  ? s
                                  : s.kind === 'polygon'
                                    ? {
                                        ...s,
                                        zoneType: 'obstacle',
                                        obstacleKind: 'house',
                                        edgeCurves: s.points.map(() => null),
                                      }
                                    : {
                                        ...s,
                                        zoneType: 'obstacle',
                                        obstacleKind: 'house',
                                      }
                              )
                            }
                            className={`py-1.5 text-xs font-medium rounded transition-colors cursor-pointer ${
                              isHouseObstacle(selectedShape)
                                ? 'bg-white text-[#141C18] shadow-xs'
                                : 'text-[#57665E]'
                            }`}
                          >
                            Дом
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              updateSelectedShape((s) =>
                                s.kind === 'tree'
                                  ? s
                                  : {
                                      ...s,
                                      zoneType: 'obstacle',
                                      obstacleKind: 'path',
                                    }
                              )
                            }
                            className={`py-1.5 text-xs font-medium rounded transition-colors cursor-pointer ${
                              selectedShape.zoneType === 'obstacle' &&
                              !isHouseObstacle(selectedShape)
                                ? 'bg-white text-[#141C18] shadow-xs'
                                : 'text-[#57665E]'
                            }`}
                          >
                            Дорожка
                          </button>
                        </div>
                      )}

                      {/* Exact Numeric Dimension Inputs */}
                      {selectedShape.kind === 'rect' && (
                        <div className="space-y-2.5">
                          <div className="grid grid-cols-2 gap-2.5">
                            <div>
                              <label className="block text-[11px] text-[#57665E] mb-1">
                                Ширина (м)
                              </label>
                              <input
                                type="number"
                                step="0.5"
                                min="0.5"
                                max={MAX_FIELD_METERS}
                                value={selectedShape.width}
                                onChange={(e) => {
                                  const val = Math.max(
                                    0.5,
                                    Math.min(
                                      MAX_FIELD_METERS,
                                      Number(e.target.value) || 0.5
                                    )
                                  );
                                  expandFieldToPoint({
                                    x: selectedShape.x + val,
                                    y: selectedShape.y + selectedShape.height,
                                  });
                                  updateSelectedShape((s) =>
                                    s.kind === 'rect'
                                      ? { ...s, width: roundTo(val, 2) }
                                      : s
                                  );
                                }}
                                className="w-full px-2.5 py-1.5 text-xs font-mono-tech rounded border border-[#DCE2D8] text-[#141C18] focus:outline-none focus:border-[#15803D]"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] text-[#57665E] mb-1">
                                Длина (м)
                              </label>
                              <input
                                type="number"
                                step="0.5"
                                min="0.5"
                                max={MAX_FIELD_METERS}
                                value={selectedShape.height}
                                onChange={(e) => {
                                  const val = Math.max(
                                    0.5,
                                    Math.min(
                                      MAX_FIELD_METERS,
                                      Number(e.target.value) || 0.5
                                    )
                                  );
                                  expandFieldToPoint({
                                    x: selectedShape.x + selectedShape.width,
                                    y: selectedShape.y + val,
                                  });
                                  updateSelectedShape((s) =>
                                    s.kind === 'rect'
                                      ? { ...s, height: roundTo(val, 2) }
                                      : s
                                  );
                                }}
                                className="w-full px-2.5 py-1.5 text-xs font-mono-tech rounded border border-[#DCE2D8] text-[#141C18] focus:outline-none focus:border-[#15803D]"
                              />
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={() =>
                              handleConvertRectToPolygon(selectedShape.id)
                            }
                            className="w-full py-1.5 px-2.5 text-xs font-medium rounded border border-[#DCE2D8] bg-[#F7F8F6] hover:bg-[#EEF1EC] text-[#141C18] transition-colors cursor-pointer"
                          >
                            Преобразовать в сложный контур (углы)
                          </button>
                          <p className="text-[10.5px] text-[#6B7A71]">
                            {shapeSupportsCurves(selectedShape)
                              ? 'ЛКМ по любой стороне добавляет угол, а ПКМ задаёт плавную дугу.'
                              : 'ЛКМ по любой стороне добавляет угол (у дома грани остаются прямыми).'}
                          </p>
                        </div>
                      )}

                      {selectedShape.kind === 'circle' && (
                        <div>
                          <label className="block text-[11px] text-[#57665E] mb-1">
                            Радиус (м)
                          </label>
                          <input
                            type="number"
                            step="0.5"
                            min="0.5"
                            max={MAX_FIELD_METERS / 2}
                            value={selectedShape.radius}
                            onChange={(e) => {
                              const val = Math.max(
                                0.5,
                                Math.min(
                                  MAX_FIELD_METERS / 2,
                                  Number(e.target.value) || 0.5
                                )
                              );
                              expandFieldToPoint({
                                x: selectedShape.cx + val,
                                y: selectedShape.cy + val,
                              });
                              updateSelectedShape((s) =>
                                s.kind === 'circle'
                                  ? { ...s, radius: roundTo(val, 2) }
                                  : s
                              );
                            }}
                            className="w-full px-2.5 py-1.5 text-xs font-mono-tech rounded border border-[#DCE2D8] text-[#141C18] focus:outline-none focus:border-[#15803D]"
                          />
                        </div>
                      )}

                      {selectedShape.kind === 'tree' && (
                        <div className="space-y-2.5">
                          <div className="grid grid-cols-2 gap-2.5">
                            <div>
                              <label className="block text-[11px] text-[#57665E] mb-1">
                                Радиус кроны (м)
                              </label>
                              <input
                                type="number"
                                step="0.25"
                                min="0.5"
                                max={MAX_FIELD_METERS / 2}
                                value={selectedShape.radius}
                                onChange={(e) => {
                                  const val = Math.max(
                                    0.5,
                                    Math.min(
                                      MAX_FIELD_METERS / 2,
                                      Number(e.target.value) || 0.5
                                    )
                                  );
                                  expandFieldToPoint({
                                    x: selectedShape.cx + val,
                                    y: selectedShape.cy + val,
                                  });
                                  updateSelectedShape((s) =>
                                    s.kind === 'tree'
                                      ? { ...s, radius: roundTo(val, 2) }
                                      : s
                                  );
                                }}
                                className="w-full px-2.5 py-1.5 text-xs font-mono-tech rounded border border-[#DCE2D8] text-[#141C18] focus:outline-none focus:border-[#15803D]"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] text-[#57665E] mb-1">
                                Диаметр кроны (м)
                              </label>
                              <input
                                type="number"
                                step="0.5"
                                min="1"
                                max={MAX_FIELD_METERS}
                                value={roundTo(selectedShape.radius * 2, 2)}
                                onChange={(e) => {
                                  const diam = Math.max(
                                    1,
                                    Math.min(
                                      MAX_FIELD_METERS,
                                      Number(e.target.value) || 1
                                    )
                                  );
                                  const val = roundTo(diam / 2, 2);
                                  expandFieldToPoint({
                                    x: selectedShape.cx + val,
                                    y: selectedShape.cy + val,
                                  });
                                  updateSelectedShape((s) =>
                                    s.kind === 'tree'
                                      ? { ...s, radius: val }
                                      : s
                                  );
                                }}
                                className="w-full px-2.5 py-1.5 text-xs font-mono-tech rounded border border-[#DCE2D8] text-[#141C18] focus:outline-none focus:border-[#15803D]"
                              />
                            </div>
                          </div>

                          <div className="flex items-end gap-2">
                            <div className="flex-1">
                              <label className="block text-[11px] text-[#57665E] mb-1">
                                Масштаб кроны (%)
                              </label>
                              <input
                                type="number"
                                min="25"
                                max="300"
                                step="5"
                                value={treeScalePct}
                                onChange={(e) =>
                                  setTreeScalePct(e.target.value)
                                }
                                className="w-full px-2.5 py-1.5 text-xs font-mono-tech rounded border border-[#DCE2D8] text-[#141C18]"
                              />
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                const pct = Math.max(
                                  25,
                                  Math.min(300, Number(treeScalePct) || 100)
                                );
                                const nextR = roundTo(
                                  Math.max(
                                    0.5,
                                    Math.min(
                                      MAX_FIELD_METERS / 2,
                                      (selectedShape.radius * pct) / 100
                                    )
                                  ),
                                  2
                                );
                                expandFieldToPoint({
                                  x: selectedShape.cx + nextR,
                                  y: selectedShape.cy + nextR,
                                });
                                updateSelectedShape((s) =>
                                  s.kind === 'tree' ? { ...s, radius: nextR } : s
                                );
                                setTreeScalePct('100');
                              }}
                              className="px-3 py-1.5 text-xs font-medium rounded border border-[#DCE2D8] bg-[#F7F8F6] hover:bg-[#EEF1EC] text-[#141C18] cursor-pointer"
                            >
                              Применить
                            </button>
                          </div>
                          <p className="text-[10.5px] text-[#6B7A71]">
                            Потяните за любую из 4 точек на контуре дерева или задайте масштаб здесь. Площадь полива газона под кроной сохраняется.
                          </p>
                        </div>
                      )}

                      {selectedShape.kind === 'polygon' && (
                        <div className="space-y-2.5">
                          <div className="flex items-end gap-2">
                            <div className="flex-1">
                              <label className="block text-[11px] text-[#57665E] mb-1">
                                Масштаб контура (%)
                              </label>
                              <input
                                type="number"
                                min="25"
                                max="300"
                                step="5"
                                value={polygonScalePct}
                                onChange={(e) =>
                                  setPolygonScalePct(e.target.value)
                                }
                                className="w-full px-2.5 py-1.5 text-xs font-mono-tech rounded border border-[#DCE2D8] text-[#141C18]"
                              />
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                const pct = Math.max(
                                  25,
                                  Math.min(300, Number(polygonScalePct) || 100)
                                );
                                updateSelectedShape((s) =>
                                  s.kind === 'polygon'
                                    ? scalePolygonShape(s, pct / 100)
                                    : s
                                );
                                setPolygonScalePct('100');
                              }}
                              className="px-3 py-1.5 text-xs font-medium rounded border border-[#DCE2D8] bg-[#F7F8F6] hover:bg-[#EEF1EC] text-[#141C18] cursor-pointer"
                            >
                              Применить
                            </button>
                          </div>

                          <div>
                            <div className="text-[11px] text-[#57665E] mb-1">
                              Стороны контура ({selectedEdges.length}):
                            </div>
                            <div className="max-h-44 overflow-y-auto divide-y divide-[#EEF1EC] border border-[#EEF1EC] rounded">
                              {selectedEdges.map((edge, idx) => {
                                const canCurve =
                                  shapeSupportsCurves(selectedShape);
                                const hasCurveHandle =
                                  canCurve &&
                                  Boolean(selectedShape.edgeCurves?.[idx]);
                                const defaultLengthText = String(
                                  roundTo(edge.length, 1)
                                );
                                const draftVal =
                                  edgeLengthDrafts[idx] ?? defaultLengthText;

                                const commitEdgeLengthInput = () => {
                                  const raw = edgeLengthDrafts[idx];
                                  if (raw === undefined) return;
                                  const parsed = Number(
                                    raw.trim().replace(',', '.')
                                  );
                                  setEdgeLengthDrafts((prev) => {
                                    const copy = { ...prev };
                                    delete copy[idx];
                                    return copy;
                                  });
                                  if (!Number.isFinite(parsed) || parsed <= 0) {
                                    return;
                                  }
                                  if (Math.abs(parsed - edge.length) < 0.01) {
                                    return;
                                  }
                                  handleSetEdgeLength(
                                    selectedShape.id,
                                    idx,
                                    parsed
                                  );
                                };

                                return (
                                  <div
                                    key={idx}
                                    onMouseEnter={() =>
                                      setHighlightedEdgeIdx(idx)
                                    }
                                    onMouseLeave={() =>
                                      setHighlightedEdgeIdx((prev) =>
                                        prev === idx ? null : prev
                                      )
                                    }
                                    className="flex items-center justify-between gap-1.5 px-2 py-1 text-xs hover:bg-[#F7F8F6] transition-colors"
                                  >
                                    <span className="text-[11px] text-[#57665E] truncate">
                                      {edge.curved
                                        ? `Дуга ${idx + 1}`
                                        : `Сторона ${idx + 1}`}
                                    </span>
                                    <div className="flex items-center gap-1 shrink-0">
                                      <div className="flex items-center gap-0.5">
                                        <input
                                          type="text"
                                          inputMode="decimal"
                                          aria-label={`Длина стороны ${idx + 1} в метрах`}
                                          value={draftVal}
                                          onFocus={(e) => {
                                            if (
                                              skipBlurCommitEdgeRef.current ===
                                              idx
                                            ) {
                                              skipBlurCommitEdgeRef.current =
                                                null;
                                            }
                                            setHighlightedEdgeIdx(idx);
                                            setEdgeLengthDrafts((prev) => ({
                                              ...prev,
                                              [idx]: defaultLengthText,
                                            }));
                                            e.currentTarget.select();
                                          }}
                                          onChange={(e) => {
                                            const val = e.target.value;
                                            setEdgeLengthDrafts((prev) => ({
                                              ...prev,
                                              [idx]: val,
                                            }));
                                          }}
                                          onKeyDown={(e) => {
                                            if (e.key === 'Enter') {
                                              e.preventDefault();
                                              skipBlurCommitEdgeRef.current =
                                                idx;
                                              commitEdgeLengthInput();
                                              e.currentTarget.blur();
                                            } else if (e.key === 'Escape') {
                                              e.preventDefault();
                                              skipBlurCommitEdgeRef.current =
                                                idx;
                                              setEdgeLengthDrafts((prev) => {
                                                const copy = { ...prev };
                                                delete copy[idx];
                                                return copy;
                                              });
                                              e.currentTarget.blur();
                                            }
                                          }}
                                          onBlur={() => {
                                            setHighlightedEdgeIdx((prev) =>
                                              prev === idx ? null : prev
                                            );
                                            if (
                                              skipBlurCommitEdgeRef.current ===
                                              idx
                                            ) {
                                              skipBlurCommitEdgeRef.current =
                                                null;
                                              return;
                                            }
                                            commitEdgeLengthInput();
                                          }}
                                          className="w-14 px-1.5 py-0.5 text-right text-xs font-mono-tech font-medium rounded border border-[#DCE2D8] bg-white text-[#141C18] focus:outline-none focus:border-[#15803D]"
                                        />
                                        <span className="text-[11px] text-[#57665E]">
                                          м
                                        </span>
                                      </div>
                                      {canCurve && (
                                        <button
                                          type="button"
                                          onClick={() =>
                                            handleToggleEdgeCurve(
                                              selectedShape.id,
                                              idx
                                            )
                                          }
                                          title={
                                            hasCurveHandle
                                              ? 'Выпрямить дугу'
                                              : 'Изогнуть сторону в плавную дугу'
                                          }
                                          className={`px-1.5 py-0.5 text-[10.5px] font-medium rounded border cursor-pointer ${
                                            hasCurveHandle
                                              ? 'border-[#0284C7] bg-[#E0F2FE] text-[#0369A1]'
                                              : 'border-[#DCE2D8] text-[#4A5850] hover:bg-[#F7F8F6]'
                                          }`}
                                        >
                                          {hasCurveHandle ? 'Прямая' : 'Дуга'}
                                        </button>
                                      )}
                                      <button
                                        type="button"
                                        onClick={() =>
                                          handleInsertVertexOnEdge(
                                            selectedShape.id,
                                            idx
                                          )
                                        }
                                        title="Добавить точку на этой стороне"
                                        className={`px-1.5 py-0.5 text-[10.5px] font-medium rounded border border-[#DCE2D8] cursor-pointer ${
                                          selectedShape.zoneType === 'obstacle'
                                            ? 'text-[#334155] hover:bg-[#EEF1EC]'
                                            : 'text-[#15803D] hover:bg-[#EEF7F1]'
                                        }`}
                                      >
                                        + точка
                                      </button>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                            <p className="text-[10.5px] text-[#6B7A71] mt-1.5">
                              {shapeSupportsCurves(selectedShape)
                                ? 'Введите точную длину стороны в метрах и нажмите Enter · ЛКМ по линии добавляет угол, ПКМ задаёт дугу.'
                                : 'Введите точную длину стороны в метрах и нажмите Enter · ЛКМ по линии или «+ точка» добавляет угол.'}
                            </p>
                          </div>
                        </div>
                      )}

                      {(() => {
                        const info = shapeAreaDetails.get(selectedShape.id) ?? {
                          gross: shapeArea(selectedShape),
                          overlap: 0,
                          net: shapeArea(selectedShape),
                        };
                        const hasDeduction =
                          selectedShape.zoneType === 'lawn' && info.overlap >= 0.05;
                        return (
                          <div className="pt-2 border-t border-[#EEF1EC] space-y-1.5 text-xs">
                            <div className="flex items-center justify-between">
                              <span className="text-[#57665E]">
                                {selectedShape.kind === 'tree'
                                  ? 'Проекция кроны'
                                  : hasDeduction
                                    ? 'Площадь газона (чистая)'
                                    : 'Площадь контура'}
                              </span>
                              <span
                                className={`font-mono-tech font-semibold ${
                                  hasDeduction ? 'text-[#15803D]' : 'text-[#141C18]'
                                }`}
                              >
                                {formatArea(info.net)}
                              </span>
                            </div>
                            {hasDeduction && (
                              <>
                                <div className="flex items-center justify-between text-[11px]">
                                  <span className="text-[#6B7A71]">Весь контур</span>
                                  <span className="font-mono-tech text-[#57665E]">
                                    {formatArea(info.gross)}
                                  </span>
                                </div>
                                <div className="flex items-center justify-between text-[11px]">
                                  <span className="text-[#6B7A71]">
                                    Вычет (дом / дорожки)
                                  </span>
                                  <span className="font-mono-tech text-[#475569]">
                                    −{formatArea(info.overlap)}
                                  </span>
                                </div>
                              </>
                            )}
                          </div>
                        );
                      })()}
                      {(() => {
                        if (selectedShape.kind === 'tree') {
                          return (
                            <div className="flex items-center justify-between text-xs">
                              <span className="text-[#57665E]">Диаметр кроны</span>
                              <span className="font-mono-tech font-semibold text-[#141C18]">
                                {formatMeters(selectedShape.radius * 2)}
                              </span>
                            </div>
                          );
                        }
                        const grossPerim = shapePerimeter(selectedShape);
                        const netPerim =
                          selectedShape.zoneType === 'lawn'
                            ? getEffectiveLawnPerimeter(
                                selectedShape,
                                obstacleShapes
                              )
                            : grossPerim;
                        const perimChanged =
                          selectedShape.zoneType === 'lawn' &&
                          Math.abs(netPerim - grossPerim) >= 0.05;
                        return (
                          <div className="space-y-1 text-xs">
                            <div className="flex items-center justify-between">
                              <span className="text-[#57665E]">
                                {perimChanged ? 'Периметр полива' : 'Периметр'}
                              </span>
                              <span className="font-mono-tech font-semibold text-[#141C18]">
                                {formatMeters(netPerim)}
                              </span>
                            </div>
                            {perimChanged && (
                              <div className="flex items-center justify-between text-[11px]">
                                <span className="text-[#6B7A71]">
                                  Периметр контура
                                </span>
                                <span className="font-mono-tech text-[#57665E]">
                                  {formatMeters(grossPerim)}
                                </span>
                              </div>
                            )}
                          </div>
                        );
                      })()}
                    </div>
                  )}
                </div>
              </div>

              {/* Actions at bottom of Inspector */}
              <div className="p-5 pt-0 space-y-2.5">
                <button
                  type="button"
                  onClick={onAttachToQuote}
                  className={`w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 text-sm font-semibold text-white bg-[#15803D] rounded-lg transition-colors cursor-pointer ${
                    summary.netLawnArea <= 0
                      ? 'opacity-65 hover:opacity-80'
                      : 'hover:bg-[#166534]'
                  }`}
                >
                  <Send className="w-4 h-4" />
                  <span>Отправить чертёж на расчёт</span>
                </button>

                <div className="pt-1 space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] text-[#57665E]">
                    <span>Скачать чертёж с размерами</span>
                    <Download className="w-3.5 h-3.5 text-[#57665E]" />
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleExportPlan('png')}
                      disabled={shapes.length === 0 || exportingFormat !== null}
                      title="Скачать чертёж картинкой PNG с расчётом"
                      className="inline-flex items-center justify-center gap-1.5 py-2 px-2.5 text-xs font-semibold text-[#141C18] bg-white border border-[#DCE2D8] hover:bg-[#EEF1EC] hover:border-[#15803D]/50 disabled:opacity-45 disabled:cursor-not-allowed rounded-lg transition-colors cursor-pointer"
                    >
                      {exportingFormat === 'png' ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-[#15803D]" />
                      ) : (
                        <ImageIcon className="w-3.5 h-3.5 text-[#15803D]" />
                      )}
                      <span>PNG</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleExportPlan('pdf')}
                      disabled={shapes.length === 0 || exportingFormat !== null}
                      title="Скачать чертёж в PDF (А4) с таблицей расчёта"
                      className="inline-flex items-center justify-center gap-1.5 py-2 px-2.5 text-xs font-semibold text-[#141C18] bg-white border border-[#DCE2D8] hover:bg-[#EEF1EC] hover:border-[#15803D]/50 disabled:opacity-45 disabled:cursor-not-allowed rounded-lg transition-colors cursor-pointer"
                    >
                      {exportingFormat === 'pdf' ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-[#0065AA]" />
                      ) : (
                        <FileText className="w-3.5 h-3.5 text-[#0065AA]" />
                      )}
                      <span>PDF</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleExportPlan('svg')}
                      disabled={shapes.length === 0 || exportingFormat !== null}
                      title="Скачать векторный чертёж SVG"
                      className="inline-flex items-center justify-center gap-1.5 py-2 px-2.5 text-xs font-medium text-[#57665E] bg-white border border-[#DCE2D8] hover:bg-[#EEF1EC] hover:text-[#141C18] disabled:opacity-45 disabled:cursor-not-allowed rounded-lg transition-colors cursor-pointer"
                    >
                      {exportingFormat === 'svg' ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Download className="w-3.5 h-3.5" />
                      )}
                      <span>SVG</span>
                    </button>
                  </div>
                  {exportError && (
                    <p className="text-[11px] text-[#B91C1C] leading-snug">
                      {exportError}
                    </p>
                  )}
                </div>
              </div>
            </aside>
          </div>
        </div>
      </div>
    </section>
  );
}
