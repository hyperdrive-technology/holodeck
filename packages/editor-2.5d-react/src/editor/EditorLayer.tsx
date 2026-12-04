import { useEffect, useMemo, useRef, useState } from 'react';
import { useThree, type ThreeEvent } from '@react-three/fiber';
import { Mesh, Plane, Raycaster, Vector2, Vector3, type Camera, type PerspectiveCamera } from 'three';
import { HOLODECK_KINDS } from '@holodeck/sdk';
import { Pipe } from '../../assets/process';
import { PIPE_RADIUS, pipePose } from '../../assets/process/pipe-math';
import { AREA_Y } from '../../assets/process/Area';
import { GROUND_CONTACT_EPSILON } from '../../assets/process/style';
import { SceneGraph } from '../iso/SceneGraph';
import { SceneObjectView } from '../iso/SceneObjectView';
import { gridToWorld } from '../iso/grid';
import type { IsoPlacement } from '../iso/scene';
import { claimPointer } from '../iso/use-view-pan';
import type { IsoMetrics, IsoPartDefinition } from '../registry/types';
import { placementFootprint } from '../registry/params';
import { useIsoRegistry } from '../registry/react';
import type { ContributionRegistry } from '@holodeck/sdk';
import { resolveRouteEnd } from '../routing/ports';
import { footprint, planRoute, type PlannedRoute } from './routing';
import { pointerToGrid } from './snap';
import { stamp, type EditorState, type LinkEndName, type ResizeHandle } from './editor-state';
import { canInsertWaypoint, connectorEndPoint, linkEndPoint, waypointInsertHandles } from './connect';
import { isPlacementEditable, visibleObjects } from './layers';
import { isClickSized, marqueeHits, rectFromPoints, type ScreenRect } from './marquee';
import { freePipeEnds, snapNewPlacement } from './port-snap';

/** Raycast override for meshes the pointer must see through (previews, a handle being dragged). */
const NO_RAYCAST = () => undefined;

/** Selection halos drawn at most (a select-all on a huge plant still shows the first N). */
const MAX_HALOS = 400;

/**
 * The invisible floor catcher sits just under the area slab (which itself
 * sits just under y = 0, see AREA_Y). If it were above the slab, R3F would
 * deliver a press to the catcher before the area object and a click on an
 * area would act twice (floor-click + area handler). The floor grid is
 * lower still and is not raycastable.
 */
const PICK_PLANE_Y = AREA_Y - GROUND_CONTACT_EPSILON;
const GROUND = new Plane(new Vector3(0, 1, 0), 0);
const hit = new Vector3();

function gridFromEvent(event: ThreeEvent<PointerEvent>): { x: number; y: number } {
  return pointerToGrid(event.point.x, event.point.z);
}

/** Catcher hits re-projected along the pointer ray onto y = 0, so the lowered plane does not shift snapping. */
function groundGridFromEvent(event: ThreeEvent<PointerEvent>): { x: number; y: number } {
  const p = event.ray.intersectPlane(GROUND, hit);
  return p ? pointerToGrid(p.x, p.z) : gridFromEvent(event);
}

/**
 * Scene input for the editor. View panning is not handled here: IsoCanvas
 * pans on any left press that no handler below claimed (`claimPointer`), and
 * on right / middle / Space presses. What this layer claims:
 * - Edit + select mode, press on an object: that is a move drag (of the
 *   whole selection when the object is part of it); Shift+press toggles it
 *   in the selection instead.
 * - Edit + select mode, Shift+press on empty floor: a marquee selection.
 * - Edit + place / draw-pipe / draw-connector mode, any left press: that places / routes.
 * - Connector end handles (one selected connector): drag to re-anchor.
 * Run mode, empty floor in select mode, and parts on locked layers stay
 * unclaimed, so they pan. Parts on hidden layers are not drawn at all.
 */
export function EditorLayer({
  state,
  spacePan,
  onCursor,
  onFloorClick,
  onDragStart,
  onDragMove,
  onDragEnd,
  onHoverObject,
  metrics,
  readOnly = false,
  onSelectObject,
  onResizeStart,
  onResizeMove,
  onResizeEnd,
  onMarquee,
  onMarqueeSelect,
  onLinkDragStart,
  onLinkDragEnd,
  onWaypointInsert,
  onWaypointDragStart,
  onWaypointRemove,
}: {
  state: EditorState;
  spacePan: boolean;
  onCursor: (x: number, y: number) => void;
  onFloorClick: (x: number, y: number) => void;
  onDragStart: (id: string, x: number, y: number) => void;
  /** `detach`: Alt is held (move the parts without their pipes). */
  onDragMove: (x: number, y: number, detach?: boolean) => void;
  onDragEnd: () => void;
  /** Pointer entered (true) or left (false) every scene object; drives the grab vs default cursor. */
  onHoverObject?: (over: boolean) => void;
  metrics?: IsoMetrics;
  /** Run mode: no ghost, halo or drags; clicking a part only reports it. */
  readOnly?: boolean;
  /** `additive`: Shift was held (toggle in / out of the selection). */
  onSelectObject?: (id: string, additive?: boolean) => void;
  /** Live marquee rectangle in client px (null when it ends), for the host overlay. */
  onMarquee?: (rect: ScreenRect | null) => void;
  /** Marquee released: ids whose centres fall inside. Omit to disable the marquee. */
  onMarqueeSelect?: (ids: string[], additive: boolean) => void;
  /** Connector end handles (holodeck#91). Omit both to hide them. */
  onLinkDragStart?: (id: string, end: LinkEndName) => void;
  onLinkDragEnd?: () => void;
  /**
   * Connector waypoints (holodeck#112): press a "+" midpoint handle to insert
   * one (then drag it), drag a waypoint handle to move it, double-click to
   * remove it. Omit to hide the waypoint handles.
   */
  onWaypointInsert?: (id: string, index: number, x: number, y: number) => void;
  onWaypointDragStart?: (id: string, index: number) => void;
  onWaypointRemove?: (id: string, index: number) => void;
  /** Resize handles (parts with `def.resize`). Omit to hide the handles. */
  onResizeStart?: (id: string, handle: ResizeHandle) => void;
  onResizeMove?: (value: number) => void;
  onResizeEnd?: () => void;
}) {
  const registry = useIsoRegistry();
  const placing = !readOnly && (state.mode === 'place' || state.mode === 'draw-pipe' || state.mode === 'draw-connector');
  const drawn = visibleObjects(state.scene);
  const startMarquee = useMarquee(drawn, registry, onMarquee, onMarqueeSelect);

  const moveTo = (g: { x: number; y: number }, event: ThreeEvent<PointerEvent>) => {
    onCursor(g.x, g.y);
    onDragMove(g.x, g.y, event.nativeEvent.altKey);
  };

  const handleUp = (event: ThreeEvent<PointerEvent>) => {
    onDragEnd();
    event.stopPropagation();
  };

  return (
    <group>
      <mesh
        rotation={[-Math.PI / 2, 0, 0]}
        position={[0, PICK_PLANE_Y, 0]}
        onPointerDown={(event) => {
          if (event.button !== 0 || spacePan) {
            return;
          }
          if (placing) claimPointer(event.nativeEvent);
          if (!readOnly && !placing && event.nativeEvent.shiftKey && onMarqueeSelect) {
            claimPointer(event.nativeEvent);
            startMarquee(event.nativeEvent.clientX, event.nativeEvent.clientY);
            return;
          }
          const g = groundGridFromEvent(event);
          onFloorClick(g.x, g.y);
        }}
        onPointerMove={(event) => moveTo(groundGridFromEvent(event), event)}
        onPointerUp={handleUp}
      >
        <planeGeometry args={[2000, 2000]} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} />
      </mesh>
      <group
        onPointerMove={(event) => moveTo(gridFromEvent(event), event)}
        onPointerUp={handleUp}
        onPointerOver={() => onHoverObject?.(true)}
        onPointerOut={() => onHoverObject?.(false)}
      >
        <SceneGraph
          objects={drawn}
          metrics={metrics}
          selectedId={readOnly ? null : state.selectedId}
          onObjectPointerDown={(id, event) => {
            if (event.button !== 0 || spacePan) {
              // Right / middle / Space: IsoCanvas pans. Keep the floor from also seeing it.
              event.stopPropagation();
              return;
            }
            if (readOnly) {
              // Unclaimed: a click selects, a drag also pans the view.
              onSelectObject?.(id);
              event.stopPropagation();
              return;
            }
            const target = state.scene.objects.find((o) => o.id === id);
            if (state.mode === 'select' && target && !isPlacementEditable(state.scene, target)) {
              // Locked layer: behave like empty floor (the floor catcher deselects, a drag pans).
              return;
            }
            claimPointer(event.nativeEvent);
            event.stopPropagation();
            const g = gridFromEvent(event);
            if (state.mode !== 'select') {
              onFloorClick(g.x, g.y);
              return;
            }
            if (event.nativeEvent.shiftKey) {
              onSelectObject?.(id, true);
              return;
            }
            onDragStart(id, g.x, g.y);
          }}
        />
        {!readOnly
          ? state.selectedIds.slice(0, MAX_HALOS).map((id) => {
              if (id === state.selectedId) return null;
              const o = state.scene.objects.find((p) => p.id === id);
              return o ? <SelectionHalo key={id} object={o} registry={registry} secondary /> : null;
            })
          : null}
        {state.selectedId && !readOnly
          ? (() => {
              const selected = state.scene.objects.find((o) => o.id === state.selectedId);
              const single = state.selectedIds.length <= 1;
              const isConnector = selected ? registry.get<IsoPartDefinition>(HOLODECK_KINDS.isoPart, selected.object)?.connector === true : false;
              return selected ? (
                <>
                  <SelectionHalo object={selected} registry={registry} />
                  {single && isConnector && onLinkDragStart && onLinkDragEnd ? (
                    <LinkHandles
                      state={state}
                      connector={selected}
                      registry={registry}
                      onStart={onLinkDragStart}
                      onEnd={onLinkDragEnd}
                      waypoints={onWaypointInsert && onWaypointDragStart && onWaypointRemove ? { insert: onWaypointInsert, drag: onWaypointDragStart, remove: onWaypointRemove } : undefined}
                    />
                  ) : null}
                  {single && onResizeStart && onResizeMove && onResizeEnd ? (
                    <ResizeHandles
                      object={selected}
                      registry={registry}
                      active={state.resize?.id === selected.id ? state.resize.handle : null}
                      onStart={onResizeStart}
                      onMove={onResizeMove}
                      onEnd={onResizeEnd}
                    />
                  ) : null}
                </>
              ) : null;
            })()
          : null}
      </group>
      {!readOnly && state.mode === 'place' && state.placing && state.cursor ? (
        <Ghost kind={state.placing} x={state.cursor.x} y={state.cursor.y} registry={registry} objects={state.scene.objects} />
      ) : null}
      {!readOnly && state.drag && state.drag.blocked.length > 0 ? <BlockedRunsPreview blocked={state.drag.blocked} /> : null}
      {!readOnly && state.mode === 'draw-pipe' && state.pipeStart && state.cursor ? (
        <PipePreview state={state} registry={registry} />
      ) : null}
      {!readOnly && state.mode === 'draw-connector' && state.linkStart && state.cursor
        ? (() => {
            const from = linkEndPoint(state.scene, registry, state.linkStart);
            return from ? <FloorSegment from={from} to={state.cursor} color={HANDLE_COLOR} /> : null;
          })()
        : null}
    </group>
  );
}

/**
 * The part about to be placed (place tool / palette drag), where a click or
 * drop would put it: the cursor cell, pulled onto a free pipe end when one of
 * its ports is close (port-snap.ts; placeAt applies the same snap). Free ends
 * are computed once per scene, not per pointer move.
 */
function Ghost({
  kind,
  x,
  y,
  registry,
  objects,
}: {
  kind: NonNullable<EditorState['placing']>;
  x: number;
  y: number;
  registry: ContributionRegistry;
  objects: readonly IsoPlacement[];
}) {
  const ends = useMemo(() => freePipeEnds(objects, registry), [objects, registry]);
  const ghost = useMemo(() => snapNewPlacement(stamp(registry, kind, x, y, '__ghost'), objects, registry, ends), [registry, kind, x, y, objects, ends]);
  const [wx, , wz] = gridToWorld(ghost.x, ghost.y);
  const { w, h } = footprint(registry, kind);
  return (
    <group name="place-ghost">
      <mesh position={[wx, 0.04, wz]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[w, h]} />
        <meshBasicMaterial color="#18BAE6" transparent opacity={0.28} />
      </mesh>
      <SceneObjectView object={ghost} registry={registry} />
    </group>
  );
}

/** Ghost route colours: neutral grey while a clear route exists, red when only the straight-L fallback would be drawn. */
const GHOST_OK = '#95a5a6';
const GHOST_BLOCKED = '#ff3b30';

/**
 * Live route from the first click to the hovered cell. Recomputed at most once
 * per animation frame (the cleanup cancels a pending frame when the pointer
 * moves again, so only the latest cell is routed). `@tanstack/pacer` is not a
 * dependency of this package, hence requestAnimationFrame.
 */
function useGhostRoute(state: EditorState, registry: ContributionRegistry): PlannedRoute | null {
  const [plan, setPlan] = useState<PlannedRoute | null>(null);
  const { pipeStart, pipeStartHeading, cursor, scene } = state;
  const cx = cursor?.x;
  const cy = cursor?.y;
  useEffect(() => {
    if (!pipeStart || cx === undefined || cy === undefined) {
      setPlan(null);
      return;
    }
    const frame = requestAnimationFrame(() => {
      const end = resolveRouteEnd(scene, registry, { x: cx, y: cy });
      setPlan(planRoute(scene, registry, { cell: pipeStart, heading: pipeStartHeading ?? undefined }, end));
    });
    return () => cancelAnimationFrame(frame);
  }, [scene, registry, pipeStart, pipeStartHeading, cx, cy]);
  return plan;
}

function PipePreview({ state, registry }: { state: EditorState; registry: ContributionRegistry }) {
  const plan = useGhostRoute(state, registry);
  if (!plan) {
    return null;
  }
  const band = plan.noRoute ? GHOST_BLOCKED : GHOST_OK;
  return (
    <group>
      {plan.pipes.map((pipe, i) => {
        const [wx, , wz] = gridToWorld(pipe.x, pipe.y);
        const [tx, , tz] = gridToWorld(pipe.toX, pipe.toY);
        return <Pipe key={i} from={[wx, wz]} to={[tx, tz]} band={band} />;
      })}
      {plan.bends.map((b, i) => (
        <SelectionHalo key={i} object={{ id: `elbow-preview-${i}`, object: 'elbow', x: b.x, y: b.y }} registry={registry} />
      ))}
    </group>
  );
}

/** Dash pattern of the unroutable-run ghost, in grid units. */
const DASH = 0.35;
const DASH_GAP = 0.25;

/**
 * Runs that cannot follow a drag at the current position (follow.ts): the
 * straight L they would need, drawn as a translucent red tube over a dashed
 * red floor line, so "this pipe cannot go here" reads at a glance. Like the
 * draw-pipe ghost it has no pointer handlers, so it never steals the drag.
 */
function BlockedRunsPreview({ blocked }: { blocked: NonNullable<EditorState['drag']>['blocked'] }) {
  return (
    <group name="follow-blocked">
      {blocked.flatMap((run, r) =>
        run.points.slice(1).map((to, i) => {
          const from = run.points[i]!;
          const [ax, , az] = gridToWorld(from.x, from.y);
          const [bx, , bz] = gridToWorld(to.x, to.y);
          const len = Math.hypot(bx - ax, bz - az);
          if (len < 1e-6) return null;
          const dashes = Math.max(1, Math.floor((len + DASH_GAP) / (DASH + DASH_GAP)));
          const angle = -Math.atan2(bz - az, bx - ax);
          return (
            <group key={`${r}-${i}`}>
              <BlockedTube from={[ax, az]} to={[bx, bz]} />
              {Array.from({ length: dashes }, (_, d) => {
                const t = (d * (DASH + DASH_GAP) + DASH / 2) / len;
                return (
                  <mesh
                    key={d}
                    position={[ax + (bx - ax) * t, 0.05, az + (bz - az) * t]}
                    rotation={[-Math.PI / 2, 0, angle]}
                    raycast={NO_RAYCAST}
                  >
                    <planeGeometry args={[Math.min(DASH, len), 0.3]} />
                    <meshBasicMaterial color={GHOST_BLOCKED} transparent opacity={0.9} depthWrite={false} toneMapped={false} />
                  </mesh>
                );
              })}
            </group>
          );
        }),
      )}
    </group>
  );
}

/** A translucent red tube where the blocked pipe would have to run (not a real pipe: it must not read as one). */
function BlockedTube({ from, to }: { from: [number, number]; to: [number, number] }) {
  const pose = pipePose(from, to);
  const r = PIPE_RADIUS * 1.2;
  return (
    <mesh position={pose.mid} rotation={pose.rotation} rotation-order={pose.rotationOrder} raycast={NO_RAYCAST} renderOrder={10}>
      <cylinderGeometry args={[r, r, pose.length, 16]} />
      <meshBasicMaterial color={GHOST_BLOCKED} transparent opacity={0.55} depthWrite={false} toneMapped={false} />
    </mesh>
  );
}

/** Primary selection ring colour; other selected parts get a lighter ring. */
const HALO_PRIMARY = '#18BAE6';
const HALO_SECONDARY = '#7fd6ee';

function SelectionHalo({ object, registry, secondary = false }: { object: IsoPlacement; registry: ContributionRegistry; secondary?: boolean }) {
  const [wx, , wz] = gridToWorld(object.x, object.y);
  // Per-placement footprint so the halo follows a resized vessel's radius.
  const { w, h } = placementFootprint(registry, object);
  const r = Math.max(w, h) * 0.55;
  return (
    <mesh position={[wx, 0.03, wz]} rotation={[-Math.PI / 2, 0, 0]} name={secondary ? 'selection-halo-secondary' : 'selection-halo'}>
      <ringGeometry args={[r * (secondary ? 0.9 : 0.85), r, 24]} />
      <meshBasicMaterial color={secondary ? HALO_SECONDARY : HALO_PRIMARY} />
    </mesh>
  );
}

/** Thin flat bar on the floor between two grid points (connector draw preview). */
function FloorSegment({ from, to, color }: { from: { x: number; y: number }; to: { x: number; y: number }; color: string }) {
  const [ax, , az] = gridToWorld(from.x, from.y);
  const [bx, , bz] = gridToWorld(to.x, to.y);
  const len = Math.hypot(bx - ax, bz - az);
  if (len < 1e-6) return null;
  return (
    <mesh position={[(ax + bx) / 2, 0.05, (az + bz) / 2]} rotation={[-Math.PI / 2, 0, -Math.atan2(bz - az, bx - ax)]} raycast={NO_RAYCAST}>
      <planeGeometry args={[len, 0.08]} />
      <meshBasicMaterial color={color} transparent opacity={0.8} depthWrite={false} />
    </mesh>
  );
}

/**
 * Shift+drag marquee on empty floor. Returns the start function; the live
 * rectangle goes to `onMarquee` (client px) and the hit ids to `onSelect`
 * on release. Window listeners so the drag survives leaving the canvas.
 */
function useMarquee(
  objects: readonly IsoPlacement[],
  registry: ContributionRegistry,
  onMarquee: ((rect: ScreenRect | null) => void) | undefined,
  onSelect: ((ids: string[], additive: boolean) => void) | undefined,
): (clientX: number, clientY: number) => void {
  const get = useThree((s) => s.get);
  const latest = useRef({ objects, registry, onMarquee, onSelect });
  latest.current = { objects, registry, onMarquee, onSelect };
  const cleanup = useRef<(() => void) | null>(null);
  useEffect(() => () => cleanup.current?.(), []);
  return (startX: number, startY: number) => {
    cleanup.current?.();
    const start = { x: startX, y: startY };
    let rect = rectFromPoints(start, start);
    latest.current.onMarquee?.(rect);
    const move = (event: PointerEvent) => {
      rect = rectFromPoints(start, { x: event.clientX, y: event.clientY });
      latest.current.onMarquee?.(rect);
    };
    const up = () => {
      cleanup.current?.();
      latest.current.onMarquee?.(null);
      if (isClickSized(rect)) return;
      const { camera, gl } = get();
      const box = gl.domElement.getBoundingClientRect();
      const v = new Vector3();
      const toScreen = (gx: number, gy: number) => {
        const [wx, , wz] = gridToWorld(gx, gy);
        v.set(wx, 0, wz).project(camera);
        if (!Number.isFinite(v.x) || !Number.isFinite(v.y)) return null;
        return { x: box.left + ((v.x + 1) / 2) * box.width, y: box.top + ((1 - v.y) / 2) * box.height };
      };
      latest.current.onSelect?.(marqueeHits(latest.current.objects, latest.current.registry, toScreen, rect), true);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    cleanup.current = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      cleanup.current = null;
    };
  };
}

/**
 * End handles on the selected connector (holodeck#91): press a handle, move
 * (the floor / parts report the cursor cell), release to re-anchor that end
 * on the part / port under the cursor or free it on empty floor. The handle
 * being dragged follows the cursor and ignores raycasts so it never hides
 * the part underneath.
 */
function LinkHandles({
  state,
  connector,
  registry,
  onStart,
  onEnd,
  waypoints,
}: {
  state: EditorState;
  connector: IsoPlacement;
  registry: ContributionRegistry;
  onStart: (id: string, end: LinkEndName) => void;
  onEnd: () => void;
  /** Waypoint editing (holodeck#112); omit to show end handles only. */
  waypoints?: {
    insert: (id: string, index: number, x: number, y: number) => void;
    drag: (id: string, index: number) => void;
    remove: (id: string, index: number) => void;
  };
}) {
  const drag = state.linkDrag?.id === connector.id ? state.linkDrag : null;
  const dragging = drag?.end ?? null;
  const draggingVia = drag?.end === 'via' ? drag.index : null;
  useEffect(() => {
    if (!dragging) return;
    const up = () => onEnd();
    window.addEventListener('pointerup', up);
    return () => window.removeEventListener('pointerup', up);
  }, [dragging, onEnd]);
  const press = (fn: () => void) => (event: ThreeEvent<PointerEvent>) => {
    if (event.button !== 0) return;
    claimPointer(event.nativeEvent);
    event.stopPropagation();
    fn();
  };
  const editingWaypoints = waypoints !== undefined;
  const inserts = useMemo(
    () => (editingWaypoints ? waypointInsertHandles(state.scene, registry, connector) : []),
    [editingWaypoints, state.scene, registry, connector],
  );
  const via = connector.link?.via ?? [];
  return (
    <group>
      {(['from', 'to'] as const).map((end) => {
        const live = dragging === end && state.cursor ? state.cursor : connectorEndPoint(state.scene, registry, connector, end);
        if (!live) return null;
        const [wx, , wz] = gridToWorld(live.x, live.y);
        return (
          <mesh
            key={end}
            name={`link-handle-${end}`}
            position={[wx, 0.25, wz]}
            raycast={dragging === end ? NO_RAYCAST : Mesh.prototype.raycast}
            onPointerDown={press(() => onStart(connector.id, end))}
          >
            <sphereGeometry args={[HANDLE_RADIUS * 1.2, 12, 8]} />
            <meshBasicMaterial color={dragging === end ? HANDLE_ACTIVE : HANDLE_COLOR} depthTest={false} toneMapped={false} />
          </mesh>
        );
      })}
      {waypoints
        ? via.map((p, index) => {
            const live = draggingVia === index && state.cursor ? state.cursor : p;
            const [wx, , wz] = gridToWorld(live.x, live.y);
            return (
              <mesh
                key={`via-${index}`}
                name={`waypoint-handle-${index}`}
                position={[wx, 0.25, wz]}
                raycast={draggingVia === index ? NO_RAYCAST : Mesh.prototype.raycast}
                onPointerDown={press(() => waypoints.drag(connector.id, index))}
                onDoubleClick={(event) => {
                  event.stopPropagation();
                  waypoints.remove(connector.id, index);
                }}
              >
                {/* Invisible hit sphere: the visible marker is a few px wide at normal zoom. */}
                <sphereGeometry args={[HANDLE_HIT_RADIUS, 10, 6]} />
                <meshBasicMaterial transparent opacity={0} depthWrite={false} depthTest={false} />
                <mesh raycast={NO_RAYCAST}>
                  <boxGeometry args={[HANDLE_RADIUS * 1.6, HANDLE_RADIUS * 1.6, HANDLE_RADIUS * 1.6]} />
                  <meshBasicMaterial color={draggingVia === index ? HANDLE_ACTIVE : HANDLE_COLOR} depthTest={false} toneMapped={false} />
                </mesh>
              </mesh>
            );
          })
        : null}
      {waypoints && !drag
        ? inserts.map(({ index, point }) => {
            const [wx, , wz] = gridToWorld(point.x, point.y);
            return (
              <mesh
                key={`insert-${index}`}
                name={`waypoint-insert-${index}`}
                position={[wx, 0.22, wz]}
                onPointerDown={press(() => {
                  // At the limit the insert is rejected and the drag would grab via[index] (holodeck#126).
                  if (!canInsertWaypoint(connector)) return;
                  // Insert (one undo step), then keep dragging the new waypoint (a second step if it moves).
                  waypoints.insert(connector.id, index, point.x, point.y);
                  waypoints.drag(connector.id, index);
                })}
              >
                <sphereGeometry args={[HANDLE_HIT_RADIUS, 10, 6]} />
                <meshBasicMaterial transparent opacity={0} depthWrite={false} depthTest={false} />
                <mesh raycast={NO_RAYCAST}>
                  <sphereGeometry args={[HANDLE_RADIUS * 0.8, 10, 6]} />
                  <meshBasicMaterial color={HANDLE_COLOR} transparent opacity={0.55} depthTest={false} toneMapped={false} />
                </mesh>
              </mesh>
            );
          })
        : null}
    </group>
  );
}

const HANDLE_COLOR = '#18BAE6';
const HANDLE_ACTIVE = '#ff9f1c';
const HANDLE_RADIUS = 0.14;
/** Pick radius (grid cells) of the connector end / waypoint handles; larger than the drawn marker. */
const HANDLE_HIT_RADIUS = 0.4;
/** Screen-right in the default iso view (camera on +X+Z): world (+X, -Z). */
const SIDE_DIR: [number, number] = [Math.SQRT1_2, -Math.SQRT1_2];

const numberParam = (obj: IsoPlacement, def: IsoPartDefinition, param: string | undefined): number | null => {
  if (!param) return null;
  const v = obj.params?.[param] ?? def.params[param]?.default;
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
};

/** Pointer (CSS px, relative to the canvas) -> world point on the y = 0 floor. */
function floorPoint(camera: Camera, size: { width: number; height: number }, px: number, py: number): Vector3 | null {
  const ndc = new Vector2((px / size.width) * 2 - 1, -(py / size.height) * 2 + 1);
  const ray = new Raycaster();
  ray.setFromCamera(ndc, camera);
  const hit = new Vector3();
  return ray.ray.intersectPlane(new Plane(new Vector3(0, 1, 0), 0), hit) ? hit : null;
}

/**
 * World units per CSS pixel of vertical screen motion. An orthographic
 * camera's zoom is px per world unit along its own axes; world +Y projects
 * onto screen-up by the camera up vector's Y (cos of the elevation angle,
 * ~0.816 for the true-isometric rig). A perspective camera (3D view) has no
 * single scale: pass the view height and the point being dragged, and a
 * small vertical step at that point is projected to measure it exactly.
 */
export function heightPerPixel(camera: Camera, viewHeight = 0, at?: Vector3): number {
  camera.updateMatrixWorld();
  const upY = camera.matrixWorld.elements[5];
  if ((camera as PerspectiveCamera).isPerspectiveCamera && viewHeight > 0 && at) {
    const step = 0.01;
    const a = at.clone().project(camera);
    const b = at.clone().setY(at.y + step).project(camera);
    // NDC spans 2 units over the view height. Seen almost straight down a vertical step barely
    // moves on screen; floor it like the ortho branch (5% of the scale at that depth).
    const depth = Math.max(1e-3, -at.clone().applyMatrix4(camera.matrixWorldInverse).z);
    const scale = viewHeight / (2 * depth * Math.tan(((camera as PerspectiveCamera).fov * Math.PI) / 360));
    const pxPerUnitY = Math.max((Math.abs(b.y - a.y) * viewHeight) / 2 / step, 0.05 * scale);
    return 1 / Math.max(1e-6, pxPerUnitY);
  }
  const zoom = (camera as { zoom?: number }).zoom ?? 1;
  return 1 / Math.max(1e-6, zoom * Math.max(0.05, Math.abs(upY)));
}

/**
 * Height of the point on the vertical line through world (`wx`, `wz`) that
 * sits under the pointer (`px`, `py` CSS px from the canvas's top-left), or
 * null when that is undefined (the line is seen end-on, i.e. straight down,
 * or lies behind the camera). Used by the height handle in the 3D view
 * (holodeck#357): a perspective camera has no single px-per-unit scale (it
 * grows as the handle rises towards the camera), so a screen-delta times the
 * scale at the grab point drifts on long drags. Solving for the height under
 * the cursor keeps the handle on the cursor for any drag length.
 *
 * How: the line projects to a straight screen line (perspective keeps lines
 * straight). Take the point Q on it closest to the pointer, cast the ray
 * through Q and hit the vertical plane that contains the line and faces the
 * camera; since Q is on the line's projection, the hit is on the line.
 * `nearY` is a height near the handle, so the two points measured are in front
 * of the camera.
 */
export function heightUnderPointer(
  camera: Camera,
  size: { width: number; height: number },
  px: number,
  py: number,
  wx: number,
  wz: number,
  nearY = 0,
): number | null {
  if (size.width < 1 || size.height < 1) return null;
  camera.updateMatrixWorld();
  const toScreen = (y: number): [number, number] | null => {
    const p = new Vector3(wx, y, wz);
    if (p.clone().applyMatrix4(camera.matrixWorldInverse).z >= 0) return null; // behind the camera
    p.project(camera);
    return [((p.x + 1) / 2) * size.width, ((1 - p.y) / 2) * size.height];
  };
  const a = toScreen(nearY);
  const b = toScreen(nearY + 1);
  if (!a || !b) return null;
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  // Under 2 px per world unit the line is nearly a dot (seen from straight above): no stable answer.
  if (len2 < 4) return null;
  const t = ((px - a[0]) * dx + (py - a[1]) * dy) / len2;
  const qx = a[0] + t * dx;
  const qy = a[1] + t * dy;
  const ray = new Raycaster();
  ray.setFromCamera(new Vector2((qx / size.width) * 2 - 1, -(qy / size.height) * 2 + 1), camera);
  const camPos = new Vector3().setFromMatrixPosition(camera.matrixWorld);
  const normal = new Vector3(camPos.x - wx, 0, camPos.z - wz);
  if (normal.lengthSq() < 1e-12) return null;
  normal.normalize();
  const hit = new Vector3();
  if (!ray.ray.intersectPlane(new Plane().setFromNormalAndCoplanarPoint(normal, new Vector3(wx, 0, wz)), hit)) return null;
  return hit.y;
}

/**
 * Two drag handles on a resizable part: a side handle (radius) and a top
 * handle (height). The grab goes through the reducer (`resize-start`), the
 * live value comes from window pointer events so the drag survives leaving
 * the canvas, and `resize-end` commits one undo step.
 */
function ResizeHandles({
  object,
  registry,
  active,
  onStart,
  onMove,
  onEnd,
}: {
  object: IsoPlacement;
  registry: ContributionRegistry;
  active: ResizeHandle | null;
  onStart: (id: string, handle: ResizeHandle) => void;
  onMove: (value: number) => void;
  onEnd: () => void;
}) {
  const def = registry.get<IsoPartDefinition>(HOLODECK_KINDS.isoPart, object.object);
  const camera = useThree((s) => s.camera);
  const size = useThree((s) => s.size);
  const gl = useThree((s) => s.gl);
  /** `axisY`: height under the pointer at the grab (3D view only, see `heightUnderPointer`); null = screen-delta drag. */
  const grab = useRef<{ handle: ResizeHandle; clientY: number; value: number; axisY: number | null } | null>(null);

  useEffect(() => {
    if (!active) {
      grab.current = null;
      return;
    }
    const canvas = gl.domElement;
    const [wx, , wz] = gridToWorld(object.x, object.y);
    const move = (event: PointerEvent) => {
      const g = grab.current;
      if (!g) return;
      if (g.handle === 'radius') {
        const rect = canvas.getBoundingClientRect();
        const hit = floorPoint(camera, size, event.clientX - rect.left, event.clientY - rect.top);
        if (hit) onMove(Math.hypot(hit.x - wx, hit.z - wz));
      } else {
        if (g.axisY !== null) {
          // 3D: the height under the cursor, offset by where on the handle the grab was.
          const rect = canvas.getBoundingClientRect();
          const y = heightUnderPointer(camera, size, event.clientX - rect.left, event.clientY - rect.top, wx, wz, g.axisY);
          if (y !== null) {
            onMove(g.value + (y - g.axisY));
            return;
          }
        }
        onMove(g.value + (g.clientY - event.clientY) * heightPerPixel(camera, size.height, new Vector3(wx, g.value, wz)));
      }
    };
    const up = () => {
      grab.current = null;
      onEnd();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
  }, [active, camera, size, gl, object.x, object.y, onMove, onEnd]);

  if (!def?.resize) return null;
  const radius = numberParam(object, def, def.resize.radius);
  const height = numberParam(object, def, def.resize.height);
  const [wx, , wz] = gridToWorld(object.x, object.y);
  const topY = def.resize.topY?.(object) ?? (height ?? 1) + 0.4;
  const start = (handle: ResizeHandle, value: number) => (event: ThreeEvent<PointerEvent>) => {
    if (event.button !== 0) return;
    claimPointer(event.nativeEvent);
    event.stopPropagation();
    let axisY: number | null = null;
    if (handle === 'height' && (camera as PerspectiveCamera).isPerspectiveCamera) {
      const rect = gl.domElement.getBoundingClientRect();
      axisY = heightUnderPointer(camera, size, event.nativeEvent.clientX - rect.left, event.nativeEvent.clientY - rect.top, wx, wz, topY);
    }
    grab.current = { handle, clientY: event.nativeEvent.clientY, value, axisY };
    onStart(object.id, handle);
  };
  return (
    <group>
      {def.resize.radius && radius !== null ? (
        <mesh
          name="resize-handle-radius"
          position={[wx + SIDE_DIR[0] * radius, Math.max(0.3, topY * 0.45), wz + SIDE_DIR[1] * radius]}
          onPointerDown={start('radius', radius)}
        >
          <sphereGeometry args={[HANDLE_RADIUS, 12, 8]} />
          <meshBasicMaterial color={active === 'radius' ? HANDLE_ACTIVE : HANDLE_COLOR} depthTest={false} toneMapped={false} />
        </mesh>
      ) : null}
      {def.resize.height && height !== null ? (
        <mesh name="resize-handle-height" position={[wx, topY, wz]} onPointerDown={start('height', height)}>
          <sphereGeometry args={[HANDLE_RADIUS, 12, 8]} />
          <meshBasicMaterial color={active === 'height' ? HANDLE_ACTIVE : HANDLE_COLOR} depthTest={false} toneMapped={false} />
        </mesh>
      ) : null}
    </group>
  );
}
