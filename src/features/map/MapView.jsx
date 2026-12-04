import { Suspense, lazy, useState } from 'react';
import { createPortal } from 'react-dom';
import { MapContainer, TileLayer, ZoomControl } from 'react-leaflet';

import { Map3DBoundary } from '../map3d/Map3DBoundary.jsx';
import { LocationMarker } from './LocationMarker.jsx';
import { MapClickHandler } from './MapClickHandler.jsx';
import { MapFocusHandler } from './MapFocusHandler.jsx';
import { NavigationMarker } from './NavigationMarker.jsx';
import { RouteLayer } from './RouteLayer.jsx';
import { isCalmWind } from './routeWind.js';
import { MAP_BOUNDS, MAP_MIN_ZOOM } from './zaragozaArea.js';

const ZARAGOZA_CENTER = [41.6488, -0.8891];
const noop = () => {};
// MapLibre is only downloaded when the 3D view is opened.
const Map3DView = lazy(() => import('../map3d/Map3DView.jsx'));

function midpoint(geometry) {
  const coordinates = geometry?.coordinates;
  if (!coordinates?.length) return null;
  const [lng, lat] = coordinates[Math.floor(coordinates.length / 2)];
  return { lat, lng };
}

export function MapView({
  activePoint = 'origin',
  destination,
  focusPoint,
  onSelectPoint = noop,
  origin,
  fastestRoute,
  shadedRoute,
  showWind = false,
  alternativeLabel = 'Tu ruta',
  selectedRouteType = 'fastest',
  selectedStepGeometry = null,
  navigationPosition = null,
  followNavigation = false,
  onNavigationDrag = noop,
  solarDate,
  solarTime,
  // The guided assistant (PBI-22): its button goes in the column of the map; null hides it.
  onOpenGuidedAssistant = null,
}) {
  const [map, setMap] = useState(null);
  const [view3d, setView3d] = useState(null);
  // «Evitar el viento»: the wind of each stretch of both routes, on the map and in 3D. Only routes
  // that the backend measured with wind carry it.
  const hasWind = Boolean(showWind && (fastestRoute?.windStretches || shadedRoute?.windStretches));
  // Off by default: the routes keep their usual colours until the user asks to see the wind. The
  // button of the map and the one of the 3D view are the same switch.
  const [isWindShown, setIsWindShown] = useState(false);
  const showsWind = hasWind && isWindShown;
  const fastestWind = (showsWind && fastestRoute?.windStretches) || null;
  const shadedWind = (showsWind && shadedRoute?.windStretches) || null;
  const shownWinds = [fastestWind, shadedWind].filter(Boolean);
  const toggleWind = () => setIsWindShown((shown) => !shown);

  // The 3D view opens on the route, or else on what the map shows.
  function open3d() {
    const routeCentre = midpoint((shadedRoute ?? fastestRoute)?.geometry);
    const mapCentre = map?.getCenter();
    const center =
      routeCentre ??
      (mapCentre
        ? { lat: mapCentre.lat, lng: mapCentre.lng }
        : { lat: ZARAGOZA_CENTER[0], lng: ZARAGOZA_CENTER[1] });
    setView3d({ center });
  }

  return (
    <div className="map-wrapper">
      <MapContainer
        ref={setMap}
        center={ZARAGOZA_CENTER}
        zoom={13}
        minZoom={MAP_MIN_ZOOM}
        maxBounds={MAP_BOUNDS}
        maxBoundsViscosity={1}
        zoomControl={false}
        className="map-view"
        scrollWheelZoom
      >
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors | Rutas: <a href="https://openrouteservice.org/">OpenRouteService</a> by HeiGIT'
          bounds={MAP_BOUNDS}
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
        <ZoomControl position="topright" />
        <MapClickHandler onSelectPoint={onSelectPoint} />
        <MapFocusHandler point={focusPoint} />
        <RouteLayer
          fastestGeometry={fastestRoute?.geometry}
          shadedGeometry={shadedRoute?.geometry}
          selectedRouteType={selectedRouteType}
          fastestWindStretches={fastestWind}
          shadedWindStretches={shadedWind}
          selectedStepGeometry={selectedStepGeometry}
        />
        <LocationMarker point={origin} title="Origen" type="origin" />
        <LocationMarker point={destination} title="Destino" type="destination" />
        <NavigationMarker
          position={navigationPosition}
          follow={followNavigation}
          onUserDrag={onNavigationDrag}
        />
      </MapContainer>
      {/* The column of buttons under the zoom: the guided assistant (PBI-22), the 3D view and, with
          «Evitar el viento», the wind of the route right under «3D». */}
      <div className="map-side-buttons">
        {onOpenGuidedAssistant && (
          <button
            type="button"
            className="map-side-button map-guided-button"
            data-guided-open
            data-tour="guided-assistant"
            onClick={onOpenGuidedAssistant}
            aria-label="Te ayudo paso a paso"
            title="Te ayudo paso a paso"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M5 5h14v10H9l-4 4V5Z" />
              <path d="M9 9h6M9 12h4" />
            </svg>
          </button>
        )}
        <button
          type="button"
          className="map-side-button map-3d-button"
          data-tour="map-3d"
          onClick={open3d}
          aria-label="Ver en 3D el sol y las sombras"
          title="Ver en 3D el sol y las sombras"
        >
          3D
        </button>
        {hasWind && (
          <button
            type="button"
            className="map-side-button map-wind-button"
            data-tour="map-wind"
            aria-pressed={isWindShown}
            onClick={toggleWind}
            aria-label="Pintar la ruta según el viento"
            title="Pintar la ruta según el viento"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M3 8h11a3 3 0 1 0-3-3M3 12h15a3 3 0 1 1-3 3M3 16h8" />
            </svg>
          </button>
        )}
      </div>
      {view3d &&
        // Over the whole page: inside the map it stayed under the panels of the app.
        createPortal(
          <Map3DBoundary onClose={() => setView3d(null)}>
            <Suspense fallback={<div className="map3d map3d-fallback">Cargando vista 3D…</div>}>
              <Map3DView
                center={view3d.center}
                date={solarDate}
                time={solarTime}
                // Same lines as the 2D map: dashed fastest only next to the alternative.
                fastestGeometry={shadedRoute ? fastestRoute?.geometry : null}
                shadedGeometry={(shadedRoute ?? fastestRoute)?.geometry ?? null}
                windStretches={shadedRoute ? shadedWind : fastestWind}
                fastestWindStretches={shadedRoute ? fastestWind : null}
                hasWind={hasWind}
                isWindShown={isWindShown}
                onToggleWind={toggleWind}
                origin={origin}
                destination={destination}
                onClose={() => setView3d(null)}
              />
            </Suspense>
          </Map3DBoundary>,
          document.body
        )}
      <div className="map-selection-hint" aria-live="polite">
        Toca el mapa para fijar el {activePoint === 'origin' ? 'origen' : 'destino'}.
      </div>
      <div className="map-legend" aria-label="Leyenda de marcadores del mapa">
        <span>
          <i className="legend-dot legend-dot-origin" aria-hidden="true" />
          Origen
        </span>
        <span>
          <i className="legend-dot legend-dot-destination" aria-hidden="true" />
          Destino
        </span>
        {fastestRoute && (
          <span>
            <i
              // Same line as on the map: dashed only next to the shaded route.
              className={`legend-route ${shadedRoute ? 'legend-route-fastest' : 'legend-route-shaded'}`}
              aria-hidden="true"
            />
            La más rápida
          </span>
        )}
        {shadedRoute && (
          <span>
            <i className="legend-route legend-route-shaded" aria-hidden="true" />
            {alternativeLabel}
          </span>
        )}
        {shownWinds.length > 0 &&
          (shownWinds.every(isCalmWind) ? (
            <span>Viento flojo: no molesta en ningún tramo</span>
          ) : (
            <span>
              Viento: resguardado
              <i className="legend-wind" aria-hidden="true" />
              de cara
            </span>
          ))}
      </div>
    </div>
  );
}
