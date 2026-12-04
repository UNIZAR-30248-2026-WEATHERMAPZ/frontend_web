import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

import Map3DView from './Map3DView.jsx';
import { getShadowArea } from '../../services/api/shadowsApi.js';

const mockSources = {};
const mockMarkers = [];
const mockMap = {
  addControl: jest.fn(),
  addSource: jest.fn((id) => {
    mockSources[id] = { setData: jest.fn() };
  }),
  addLayer: jest.fn(),
  setLayoutProperty: jest.fn(),
  getSource: (id) => mockSources[id],
  centre: { lat: 41.65, lng: -0.88 },
  getCenter: () => mockMap.centre,
  // What the screen shows: 400 m around the centre.
  getBounds: () => ({
    getWest: () => mockMap.centre.lng - 0.005,
    getEast: () => mockMap.centre.lng + 0.005,
    getSouth: () => mockMap.centre.lat - 0.0036,
    getNorth: () => mockMap.centre.lat + 0.0036,
  }),
  on: jest.fn((event, handler) => {
    if (event === 'load') mockMap.loadHandler = handler;
    if (event === 'moveend') mockMap.moveHandler = handler;
  }),
  remove: jest.fn(),
  setLight: jest.fn(),
};

jest.mock(
  'maplibre-gl',
  () => ({
    Map: jest.fn(() => mockMap),
    NavigationControl: jest.fn(),
    Marker: jest.fn(({ element, anchor }) => {
      const marker = { element, anchor, remove: jest.fn() };
      marker.setLngLat = jest.fn((lngLat) => Object.assign(marker, { lngLat }) && marker);
      marker.addTo = jest.fn(() => marker);
      mockMarkers.push(marker);
      return marker;
    }),
    setWorkerUrl: jest.fn(),
  }),
  // The package only exports ES modules, which the Jest resolver does not see.
  { virtual: true }
);
jest.mock('maplibre-gl/dist/maplibre-gl.css', () => ({}), { virtual: true });
jest.mock('maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url', () => 'worker.js', {
  virtual: true,
});
jest.mock('../../services/api/shadowsApi.js', () => ({ getShadowArea: jest.fn() }));

const area = {
  status: 'calculated',
  solarPosition: { azimuthDegrees: 180, elevationDegrees: 70 },
  buildings: [{ heightM: 12, geometry: { type: 'Polygon', coordinates: [] } }],
  trees: [],
  shadow: { type: 'Polygon', coordinates: [] },
  wind: { speedKmh: 12.4, directionDeg: 315, source: 'forecast', time: '2026-07-15T14:00' },
};

function renderView(props = {}) {
  return render(
    <Map3DView
      center={{ lat: 41.65, lng: -0.88 }}
      date="2026-07-15"
      time="14:00"
      onClose={jest.fn()}
      {...props}
    />
  );
}

describe('Map3DView', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    getShadowArea.mockReset();
    mockMap.setLight.mockClear();
    mockMap.centre = { lat: 41.65, lng: -0.88 };
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('loads the area at the chosen time and paints the shadow with the sun of that time', async () => {
    getShadowArea.mockResolvedValue(area);
    renderView();
    act(() => mockMap.loadHandler());
    await act(async () => {
      jest.advanceTimersByTime(300);
    });

    expect(getShadowArea).toHaveBeenCalledWith(
      expect.objectContaining({ date: '2026-07-15', time: '14:00' })
    );
    await waitFor(() => expect(mockSources.shadow.setData).toHaveBeenCalled());
    expect(mockSources.buildings.setData).toHaveBeenLastCalledWith(
      expect.objectContaining({
        features: [expect.objectContaining({ properties: { height: 12 } })],
      })
    );
    expect(mockMap.setLight).toHaveBeenCalledWith(
      expect.objectContaining({ position: [1.15, 180, 20] })
    );
    // Sun, wind and legend are folded until asked for.
    expect(screen.getByText('el sur')).not.toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Ver sol, viento y leyenda' }));
    expect(screen.getByText('el sur')).toBeVisible();
    expect(screen.getByText('Viento previsto: 12 km/h del noroeste')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Ocultar sol, viento y leyenda' })).toHaveAttribute(
      'aria-expanded',
      'true'
    );
  });

  it('asks again when the hour changes', async () => {
    getShadowArea.mockResolvedValue(area);
    renderView();
    await act(async () => {
      jest.advanceTimersByTime(300);
    });

    fireEvent.change(screen.getByRole('slider'), { target: { value: '26' } });
    await act(async () => {
      jest.advanceTimersByTime(300);
    });

    expect(getShadowArea).toHaveBeenLastCalledWith(expect.objectContaining({ time: '19:00' }));
  });

  it('loads the tiles that the screen shows, each one once', async () => {
    getShadowArea.mockResolvedValue(area);
    // In the middle of a tile, so the screen only shows that one.
    mockMap.centre = { lat: 41.6565, lng: -0.882 };
    renderView({ center: mockMap.centre });
    act(() => mockMap.loadHandler());
    await act(async () => {
      jest.advanceTimersByTime(300);
    });
    const firstCalls = getShadowArea.mock.calls.length;
    const asked = getShadowArea.mock.calls.map(([request]) => request.bbox.west.toFixed(3));
    expect(asked).toContain('-0.888');

    // A little move inside the same tile: nothing new.
    mockMap.centre = { lat: 41.6566, lng: -0.8815 };
    act(() => mockMap.moveHandler());
    await act(async () => {
      jest.advanceTimersByTime(300);
    });
    expect(getShadowArea).toHaveBeenCalledTimes(firstCalls);

    // One kilometre east: only the new tile.
    mockMap.centre = { lat: 41.6565, lng: -0.87 };
    act(() => mockMap.moveHandler());
    await act(async () => {
      jest.advanceTimersByTime(300);
    });
    expect(getShadowArea).toHaveBeenCalledTimes(firstCalls + 1);
    expect(getShadowArea.mock.calls.at(-1)[0].bbox.west).toBeCloseTo(-0.876, 6);
  });

  it('says there is no shadow with the sun too low, as the routes do', async () => {
    getShadowArea.mockResolvedValue({ ...area, status: 'sun_too_low', shadow: null });
    renderView();
    await act(async () => {
      jest.advanceTimersByTime(300);
    });

    expect(await screen.findByText(/menos de 10°/)).toBeInTheDocument();
  });

  it('shows the error of the backend and closes with Escape', async () => {
    getShadowArea.mockRejectedValue(new Error('Las sombras han tardado demasiado.'));
    const onClose = jest.fn();
    renderView({ onClose });
    await act(async () => {
      jest.advanceTimersByTime(300);
    });

    expect(await screen.findByRole('alert')).toHaveTextContent('tardado demasiado');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalled();
  });

  it('paints the route by wind with «Evitar el viento»', async () => {
    getShadowArea.mockResolvedValue(area);
    renderView({
      shadedGeometry: {
        type: 'LineString',
        coordinates: [
          [-0.88, 41.65],
          [-0.88, 41.651],
          [-0.879, 41.651],
        ],
      },
      windStretches: [
        { from: 0, to: 1, exposure: 80 },
        { from: 1, to: 2, exposure: 0 },
      ],
    });
    act(() => mockMap.loadHandler());

    const data = mockSources.wind.setData.mock.calls.at(-1)[0];
    expect(data.features.map((feature) => feature.geometry.coordinates.length)).toEqual([2, 2]);
    expect(screen.getByText(/Viento de cara/)).toBeInTheDocument();
  });

  it('draws the routes above the buildings and the origin and destination as pins', async () => {
    getShadowArea.mockResolvedValue(area);
    mockMarkers.length = 0;
    mockMap.addLayer.mockClear();
    const line = {
      type: 'LineString',
      coordinates: [
        [-0.88, 41.65],
        [-0.879, 41.651],
      ],
    };
    const { unmount } = renderView({
      fastestGeometry: line,
      shadedGeometry: line,
      origin: { lat: 41.65, lng: -0.88 },
      destination: { lat: 41.651, lng: -0.879 },
    });
    act(() => mockMap.loadHandler());

    const layers = mockMap.addLayer.mock.calls.map(([layer]) => layer);
    const order = layers.map((layer) => layer.id);
    expect(order.indexOf('shaded')).toBeGreaterThan(order.indexOf('buildings'));
    expect(order.indexOf('fastest')).toBeGreaterThan(order.indexOf('trees'));
    const paint = (id) => layers.find((layer) => layer.id === id).paint;
    expect(paint('shaded')['line-color']).toBe('#1565d8');
    expect(paint('fastest')['line-color']).toBe('#000000');
    expect(paint('fastest')['line-dasharray']).toBeDefined();

    expect(
      mockMarkers.map((marker) => [marker.element.getAttribute('aria-label'), marker.lngLat])
    ).toEqual([
      ['Origen', [-0.88, 41.65]],
      ['Destino', [-0.879, 41.651]],
    ]);
    expect(mockMarkers.every((marker) => marker.anchor === 'bottom')).toBe(true);
    expect(screen.getByText('Más rápida')).toBeInTheDocument();

    unmount();
    expect(mockMarkers.every((marker) => marker.remove.mock.calls.length > 0)).toBe(true);
  });

  it('paints both routes by wind and has the wind button of the map', async () => {
    getShadowArea.mockResolvedValue(area);
    const onToggleWind = jest.fn();
    const line = {
      type: 'LineString',
      coordinates: [
        [-0.88, 41.65],
        [-0.879, 41.651],
      ],
    };
    renderView({
      fastestGeometry: line,
      shadedGeometry: line,
      windStretches: [{ from: 0, to: 1, exposure: 30 }],
      fastestWindStretches: [{ from: 0, to: 1, exposure: 90 }],
      hasWind: true,
      isWindShown: true,
      onToggleWind,
    });
    act(() => mockMap.loadHandler());

    expect(mockSources.wind.setData.mock.calls.at(-1)[0].features).toHaveLength(1);
    expect(mockSources['fastest-wind'].setData.mock.calls.at(-1)[0].features).toHaveLength(1);
    expect(mockMap.setLayoutProperty).toHaveBeenLastCalledWith('fastest', 'visibility', 'none');
    const button = screen.getByRole('button', { name: 'Pintar la ruta según el viento' });
    expect(button).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(button);
    expect(onToggleWind).toHaveBeenCalledTimes(1);
  });

  it('has no wind button without «Evitar el viento»', () => {
    getShadowArea.mockResolvedValue(area);
    renderView();
    expect(screen.queryByRole('button', { name: 'Pintar la ruta según el viento' })).toBeNull();
  });
});
