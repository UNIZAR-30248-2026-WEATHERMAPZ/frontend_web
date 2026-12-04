import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
// Vite bundles the MapLibre worker and gives its address: MapLibre cannot find it by itself.
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import { useEffect, useRef, useState } from 'react';

import { getShadowArea } from '../../services/api/shadowsApi.js';
import {
  SLIDER_TIMES,
  areaAround,
  mergeAreas,
  tileBbox,
  tilesInView,
  buildingsCollection,
  closestSliderIndex,
  featureOf,
  sunDirection,
  windText,
  treesCollection,
} from './map3dGeometry.js';
import { isCalmWind, windStretchLines } from '../map/routeWind.js';
import { isInsideZaragoza } from '../map/zaragozaArea.js';

const OSM_STYLE = {
  version: 8,
  sources: {
    osm: {
      type: 'raster',
      tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
      tileSize: 256,
      maxzoom: 19,
      attribution: '&copy; OpenStreetMap contributors · Edificios y árboles: IDEZAR',
    },
  },
  layers: [
    {
      id: 'osm',
      type: 'raster',
      source: 'osm',
      paint: {
        'raster-saturation': -0.75,
        'raster-brightness-min': 0.25,
        'raster-contrast': -0.15,
      },
    },
  ],
};
maplibregl.setWorkerUrl(workerUrl);

const EMPTY = { type: 'FeatureCollection', features: [] };
const PLAY_STEP_MS = 1400;
const INITIAL_BEARING = -25;
// Answers kept (tile, day and hour): enough for the animation of a day over a few tiles.
const MAX_CACHED_TILES = 150;

// Origin and destination: a location pin standing on the map, above the buildings.
const PIN_LABELS = { origin: 'Origen', destination: 'Destino' };

function pinElement(kind) {
  const element = document.createElement('div');
  element.className = `map3d-pin map3d-pin-${kind}`;
  element.setAttribute('role', 'img');
  element.setAttribute('aria-label', PIN_LABELS[kind]);
  element.title = PIN_LABELS[kind];
  element.innerHTML =
    '<svg viewBox="0 0 36 48" aria-hidden="true">' +
    '<ellipse class="map3d-pin-ground" cx="18" cy="45" rx="8" ry="2.6" />' +
    '<path class="map3d-pin-body" d="M18 2C9.2 2 2 9 2 17.8 2 29.5 18 44 18 44s16-14.5 16-26.2C34 9 26.8 2 18 2Z" />' +
    '<path class="map3d-pin-shine" d="M9 12.5C10.6 8.6 14 6.3 18 6" />' +
    '<circle class="map3d-pin-dot" cx="18" cy="17.5" r="6" />' +
    '</svg>';
  return element;
}

// A route painted by stretches of wind, from sheltered to wind in the face; nothing in calm wind.
function windCollection(geometry, stretches) {
  return {
    type: 'FeatureCollection',
    features: (!stretches || isCalmWind(stretches)
      ? []
      : windStretchLines(geometry, stretches)
    ).map(({ coordinates, color }) => ({
      type: 'Feature',
      properties: { color },
      geometry: { type: 'LineString', coordinates },
    })),
  };
}

function addLayers(map) {
  map.addSource('shadow', { type: 'geojson', data: EMPTY });
  map.addSource('buildings', { type: 'geojson', data: EMPTY });
  map.addSource('trees', { type: 'geojson', data: EMPTY });
  map.addSource('fastest', { type: 'geojson', data: EMPTY });
  map.addSource('shaded', { type: 'geojson', data: EMPTY });
  map.addSource('wind', { type: 'geojson', data: EMPTY });
  map.addSource('fastest-wind', { type: 'geojson', data: EMPTY });

  map.addLayer({
    id: 'shadow',
    type: 'fill',
    source: 'shadow',
    paint: { 'fill-color': '#14213a', 'fill-opacity': 0.55 },
  });
  map.addLayer({
    id: 'buildings',
    type: 'fill-extrusion',
    source: 'buildings',
    paint: {
      'fill-extrusion-color': '#f3eee4',
      'fill-extrusion-height': ['get', 'height'],
      'fill-extrusion-base': 0,
      'fill-extrusion-opacity': 0.95,
    },
  });
  map.addLayer({
    id: 'trees',
    type: 'fill-extrusion',
    source: 'trees',
    paint: {
      'fill-extrusion-color': '#4e9a58',
      'fill-extrusion-height': ['get', 'height'],
      'fill-extrusion-base': ['get', 'base'],
      'fill-extrusion-opacity': 0.95,
    },
  });
  // The routes go after the buildings, so they are drawn above them and the buildings do not hide
  // them; a white edge separates them from the shadow and the roofs.
  const lineLayout = { 'line-cap': 'round', 'line-join': 'round' };
  map.addLayer({
    id: 'fastest-edge',
    type: 'line',
    source: 'fastest',
    layout: lineLayout,
    paint: { 'line-color': '#ffffff', 'line-width': 9 },
  });
  map.addLayer({
    id: 'fastest',
    type: 'line',
    source: 'fastest',
    layout: { 'line-join': 'round' },
    paint: { 'line-color': '#000000', 'line-width': 5, 'line-dasharray': [2, 1.2] },
  });
  // «Evitar el viento»: the fastest route by stretches too, dashed like the line it covers.
  map.addLayer({
    id: 'fastest-wind',
    type: 'line',
    source: 'fastest-wind',
    layout: { 'line-join': 'round' },
    paint: { 'line-color': ['get', 'color'], 'line-width': 5, 'line-dasharray': [2, 1.2] },
  });
  map.addLayer({
    id: 'shaded-edge',
    type: 'line',
    source: 'shaded',
    layout: lineLayout,
    paint: { 'line-color': '#ffffff', 'line-width': 12 },
  });
  map.addLayer({
    id: 'shaded',
    type: 'line',
    source: 'shaded',
    layout: lineLayout,
    paint: { 'line-color': '#1565d8', 'line-width': 7 },
  });
  // «Evitar el viento»: the route painted by stretches, with the colours of the 2D map.
  map.addLayer({
    id: 'wind',
    type: 'line',
    source: 'wind',
    layout: lineLayout,
    paint: { 'line-color': ['get', 'color'], 'line-width': 7 },
  });
}

// The light of the extruded walls comes from the sun of that time (azimuth from the north,
// polar angle from the zenith), so the sunny and shaded walls match the shadow on the ground.
function lightFor(solarPosition) {
  const elevation = Math.max(0, solarPosition?.elevationDegrees ?? 0);
  return {
    anchor: 'map',
    color: '#ffffff',
    intensity: elevation > 0 ? 0.6 : 0.15,
    position: [1.15, solarPosition?.azimuthDegrees ?? 180, 90 - Math.min(elevation, 89)],
  };
}

function statusText(area) {
  if (!area) return null;
  if (area.status === 'sun_below_horizon') return 'El sol está bajo el horizonte: no hay sombras.';
  if (area.status === 'sun_too_low') {
    return 'El sol está muy bajo (menos de 10°): no se calculan sombras, como en las rutas.';
  }
  return null;
}

export default function Map3DView({
  center,
  date: initialDate,
  time: initialTime,
  fastestGeometry = null,
  shadedGeometry = null,
  windStretches = null,
  fastestWindStretches = null,
  hasWind = false,
  isWindShown = false,
  onToggleWind = null,
  origin = null,
  destination = null,
  onClose,
}) {
  const containerRef = useRef(null);
  const closeRef = useRef(null);
  const mapRef = useRef(null);
  const cacheRef = useRef(new Map());
  const [isMapReady, setIsMapReady] = useState(false);
  // Rotation of the 3D map: the sun and wind arrows of the panel turn with it.
  const [bearing, setBearing] = useState(INITIAL_BEARING);
  const [isInfoOpen, setIsInfoOpen] = useState(false);
  // Before the map knows what it shows, the square around the centre.
  const [tiles, setTiles] = useState(() =>
    tilesInView(areaAround(center), center, isInsideZaragoza)
  );
  const [date, setDate] = useState(initialDate);
  const [timeIndex, setTimeIndex] = useState(() => closestSliderIndex(initialTime));
  const [isPlaying, setIsPlaying] = useState(false);
  const [area, setArea] = useState(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');
  const time = SLIDER_TIMES[timeIndex];

  // The map is created once; React only updates its data.
  useEffect(() => {
    closeRef.current?.focus();
    const map = new maplibregl.Map({
      container: containerRef.current,
      style: OSM_STYLE,
      center: [center.lng, center.lat],
      zoom: 16.3,
      pitch: 58,
      bearing: INITIAL_BEARING,
      maxPitch: 75,
      minZoom: 14,
      // Folded: open, the attribution stayed behind the panel on phones.
      attributionControl: { compact: true },
    });
    map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'top-right');
    // The tiles of what the screen shows: a big screen loads more city than a phone.
    function updateTiles() {
      const bounds = map.getBounds();
      const next = tilesInView(
        {
          west: bounds.getWest(),
          south: bounds.getSouth(),
          east: bounds.getEast(),
          north: bounds.getNorth(),
        },
        map.getCenter(),
        isInsideZaragoza
      );
      setTiles((current) => (current.join() === next.join() ? current : next));
    }
    map.on('load', () => {
      addLayers(map);
      setIsMapReady(true);
      updateTiles();
    });
    map.on('rotate', () => setBearing(map.getBearing()));
    map.on('moveend', updateTiles);
    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    function onKey(event) {
      if (event.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  // Routes and points of the 2D map.
  useEffect(() => {
    const map = mapRef.current;
    if (!isMapReady || !map) return;
    map.getSource('fastest').setData(featureOf(fastestGeometry));
    map.getSource('shaded').setData(featureOf(shadedGeometry));
    map.getSource('wind').setData(windCollection(shadedGeometry, windStretches));
    const fastestWind = windCollection(fastestGeometry, fastestWindStretches);
    map.getSource('fastest-wind').setData(fastestWind);
    // Painted by wind, the black dashes would show between the coloured ones.
    map.setLayoutProperty(
      'fastest',
      'visibility',
      fastestWind.features.length ? 'none' : 'visible'
    );
  }, [isMapReady, fastestGeometry, shadedGeometry, windStretches, fastestWindStretches]);

  useEffect(() => {
    const map = mapRef.current;
    if (!isMapReady || !map) return undefined;
    const markers = [
      { point: origin, kind: 'origin' },
      { point: destination, kind: 'destination' },
    ]
      .filter(({ point }) => point)
      .map(({ point, kind }) =>
        new maplibregl.Marker({ element: pinElement(kind), anchor: 'bottom' })
          .setLngLat([point.lng, point.lat])
          .addTo(map)
      );
    return () => markers.forEach((marker) => marker.remove());
  }, [isMapReady, origin, destination]);

  // Buildings, trees and shadow of the tiles at the chosen time. Each answer is kept, so the
  // animation of the day runs smoothly the second time. What is shown changes when every tile has
  // answered: half a city with the shadows of another hour would be confusing.
  useEffect(() => {
    const cache = cacheRef.current;
    const keyOf = (tile) => `${date}|${time}|${tile}`;
    const shown = () => mergeAreas(tiles.map((tile) => cache.get(keyOf(tile))).filter(Boolean));
    const missing = tiles.filter((tile) => !cache.has(keyOf(tile)));
    if (!missing.length) {
      setArea(shown());
      setError('');
      return undefined;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setIsLoading(true);
      const answers = await Promise.allSettled(
        missing.map(async (tile) => {
          const result = await getShadowArea({
            bbox: tileBbox(tile),
            date,
            time,
            signal: controller.signal,
          });
          cache.set(keyOf(tile), result);
          // The oldest answers go first.
          while (cache.size > MAX_CACHED_TILES) cache.delete(cache.keys().next().value);
        })
      );
      if (controller.signal.aborted) return;
      const failed = answers.find((answer) => answer.status === 'rejected');
      const merged = shown();
      if (merged) setArea(merged);
      // An error only when nothing could be shown; a missing tile at the edge is not worth it.
      setError(failed && !merged ? failed.reason.message : '');
      setIsLoading(false);
    }, 250);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
      setIsLoading(false);
    };
  }, [tiles, date, time]);

  useEffect(() => {
    const map = mapRef.current;
    if (!isMapReady || !map || !area) return;
    map.getSource('buildings').setData(buildingsCollection(area.buildings));
    map.getSource('trees').setData(treesCollection(area.trees));
    map.getSource('shadow').setData(area.shadows);
    map.setLight(lightFor(area.solarPosition));
  }, [isMapReady, area]);

  // «Ver el día»: moves the slider every PLAY_STEP_MS until the last hour.
  useEffect(() => {
    if (!isPlaying) return undefined;
    const timer = window.setInterval(() => {
      setTimeIndex((index) => {
        if (index >= SLIDER_TIMES.length - 1) {
          setIsPlaying(false);
          return index;
        }
        return index + 1;
      });
    }, PLAY_STEP_MS);
    return () => window.clearInterval(timer);
  }, [isPlaying]);

  function togglePlay() {
    if (!isPlaying && timeIndex >= SLIDER_TIMES.length - 1) setTimeIndex(0);
    setIsPlaying((playing) => !playing);
  }

  const solar = area?.solarPosition;
  const wind = area?.wind;
  const windLine = windText(wind);
  const message = statusText(area);

  return (
    <div className="map3d" role="dialog" aria-modal="true" aria-labelledby="map3d-title">
      <div ref={containerRef} className="map3d-canvas" data-testid="map3d-canvas" />

      <header className="map3d-header">
        <button
          ref={closeRef}
          type="button"
          className="map3d-close"
          aria-label="Cerrar vista 3D"
          onClick={onClose}
        >
          ✕
        </button>
        <h2 id="map3d-title">Vista 3D · sol y sombras</h2>
        {hasWind && onToggleWind && (
          // The same switch as the button of the map: both routes painted by wind, or not.
          <button
            type="button"
            className="map-side-button map-wind-button map3d-wind-button"
            aria-pressed={isWindShown}
            onClick={onToggleWind}
            aria-label="Pintar la ruta según el viento"
            title="Pintar la ruta según el viento"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M3 8h11a3 3 0 1 0-3-3M3 12h15a3 3 0 1 1-3 3M3 16h8" />
            </svg>
          </button>
        )}
      </header>

      <section className="map3d-panel" aria-label="Hora del sol">
        <div className="map3d-controls">
          <button
            type="button"
            className="map3d-play"
            onClick={togglePlay}
            aria-label={isPlaying ? 'Parar' : 'Ver cómo cambian las sombras durante el día'}
          >
            {isPlaying ? '❚❚' : '▶'}
          </button>
          <label className="map3d-time">
            <span>
              Hora: <strong>{time}</strong>
            </span>
            <input
              type="range"
              min="0"
              max={SLIDER_TIMES.length - 1}
              step="1"
              value={timeIndex}
              aria-valuetext={time}
              onChange={(event) => {
                setIsPlaying(false);
                setTimeIndex(Number(event.target.value));
              }}
            />
          </label>
          <label className="map3d-date">
            <span>Día</span>
            <input
              type="date"
              value={date}
              onChange={(event) => event.target.value && setDate(event.target.value)}
            />
          </label>
        </div>

        {error && (
          <p className="map3d-note map3d-error" role="alert">
            {error}
          </p>
        )}

        {/* Visible even folded: it says why there are no shadows. */}
        {message && <p className="map3d-note">{message}</p>}
        <button
          type="button"
          className="map3d-more"
          aria-expanded={isInfoOpen}
          aria-controls="map3d-info"
          onClick={() => setIsInfoOpen((open) => !open)}
        >
          <span>{isInfoOpen ? 'Ocultar sol, viento y leyenda' : 'Ver sol, viento y leyenda'}</span>
          {isLoading && <span className="map3d-loading">Calculando sombras…</span>}
          <span className="map3d-more-arrow" aria-hidden="true">
            {isInfoOpen ? '▾' : '▴'}
          </span>
        </button>
        {/* Folded by default, on the mobile and on the desktop: the map needs the room. */}
        <div id="map3d-info" className="map3d-info" hidden={!isInfoOpen}>
          <div className="map3d-sun" aria-live="polite">
            {solar && solar.elevationDegrees > 0 ? (
              <>
                <span
                  className="map3d-dial map3d-dial-sun"
                  aria-hidden="true"
                  // Points to the sun on the screen, whatever the rotation of the map.
                  style={{ '--angle': `${solar.azimuthDegrees - bearing}deg` }}
                >
                  <span>↑</span>
                </span>
                <span>
                  Sol desde <strong>{sunDirection(solar.azimuthDegrees)}</strong>, a{' '}
                  <strong>{Math.round(solar.elevationDegrees)}°</strong> de altura
                </span>
              </>
            ) : (
              <span>{solar ? 'Es de noche' : 'Cargando el sol…'}</span>
            )}
          </div>
          {windLine && (
            <div className="map3d-wind">
              {wind.speedKmh >= 1 && (
                <span
                  className="map3d-dial map3d-dial-wind"
                  aria-hidden="true"
                  // Points where the wind blows to: the opposite of where it comes from.
                  style={{ '--angle': `${wind.directionDeg + 180 - bearing}deg` }}
                >
                  <span>↑</span>
                </span>
              )}
              <span>{windLine}</span>
            </div>
          )}

          <ul className="map3d-legend" aria-label="Leyenda">
            <li>
              <i className="map3d-swatch map3d-swatch-shadow" aria-hidden="true" />
              Sombra
            </li>
            <li>
              <i className="map3d-swatch map3d-swatch-building" aria-hidden="true" />
              Edificio
            </li>
            <li>
              <i className="map3d-swatch map3d-swatch-tree" aria-hidden="true" />
              Árbol
            </li>
            {shadedGeometry && (
              <li>
                <i className="map3d-swatch map3d-swatch-route" aria-hidden="true" />
                Tu ruta
              </li>
            )}
            {fastestGeometry && (
              <li>
                <i className="map3d-swatch map3d-swatch-fastest" aria-hidden="true" />
                Más rápida
              </li>
            )}
            {(origin || destination) && (
              <li>
                <i className="map3d-swatch map3d-swatch-origin" aria-hidden="true" />
                Origen
                <i className="map3d-swatch map3d-swatch-destination" aria-hidden="true" />
                Destino
              </li>
            )}
            {[windStretches, fastestWindStretches].some(
              (stretches) => stretches && !isCalmWind(stretches)
            ) && (
              <li>
                Resguardado
                <i className="map3d-swatch legend-wind" aria-hidden="true" />
                Viento de cara
              </li>
            )}
          </ul>
        </div>
      </section>
    </div>
  );
}
