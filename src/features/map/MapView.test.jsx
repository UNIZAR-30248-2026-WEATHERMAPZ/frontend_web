import { fireEvent, render, screen } from '@testing-library/react';

import { MapView } from './MapView.jsx';
import { MAP_BOUNDS } from './zaragozaArea.js';

jest.mock('react-leaflet', () => ({
  CircleMarker: () => null,
  Circle: ({ center, radius, interactive }) => (
    <div
      data-testid="accuracy-circle"
      data-center={center.join(',')}
      data-radius={radius}
      data-interactive={String(interactive)}
    />
  ),
  MapContainer: ({ children, center, zoom, minZoom, maxBounds }) => (
    <div
      data-bounds={JSON.stringify(maxBounds)}
      data-center={center.join(',')}
      data-min-zoom={minZoom}
      data-testid="map-container"
      data-zoom={zoom}
    >
      {children}
    </div>
  ),
  Marker: ({ children, position }) => (
    <div data-position={position.join(',')} data-testid="marker">
      {children}
    </div>
  ),
  Polyline: ({ positions }) => (
    <div data-positions={JSON.stringify(positions)} data-testid="route-line" />
  ),
  Popup: ({ children }) => <div>{children}</div>,
  useMap: () => ({
    fitBounds: jest.fn(),
    flyTo: jest.fn(),
    getZoom: () => 13,
  }),
  useMapEvents: jest.fn(),
  TileLayer: ({ url }) => <div data-testid="tile-layer" data-url={url} />,
  ZoomControl: () => <div data-testid="zoom-control" />,
}));

jest.mock('../map3d/Map3DView.jsx', () => ({
  __esModule: true,
  default: ({ center, date, time, shadedGeometry, onClose }) => (
    <div
      data-testid="map3d"
      data-center={`${center.lat},${center.lng}`}
      data-when={`${date} ${time}`}
      data-route={shadedGeometry ? 'yes' : 'no'}
    >
      <button type="button" onClick={onClose}>
        Cerrar vista 3D
      </button>
    </div>
  ),
}));

describe('MapView', () => {
  it('shows a fixed 50-metre reference circle and removes it when corrected on the map', () => {
    const { rerender } = render(
      <MapView origin={{ lat: 41.65, lng: -0.89, source: 'device', accuracy: 500 }} />
    );
    expect(screen.getByTestId('accuracy-circle')).toHaveAttribute('data-radius', '50');
    expect(screen.getByTestId('accuracy-circle')).toHaveAttribute('data-center', '41.65,-0.89');
    expect(screen.getByTestId('accuracy-circle')).toHaveAttribute('data-interactive', 'false');
    expect(screen.getByText(/Círculo de referencia de 50 m/)).toBeInTheDocument();
    rerender(<MapView origin={{ lat: 41.65, lng: -0.89, source: 'map' }} />);
    expect(screen.queryByTestId('accuracy-circle')).not.toBeInTheDocument();
  });
  it('renders a Leaflet map centered on Zaragoza with OpenStreetMap tiles', () => {
    render(<MapView />);

    expect(screen.getByTestId('map-container')).toHaveAttribute('data-center', '41.6488,-0.8891');
    expect(screen.getByTestId('map-container')).toHaveAttribute('data-zoom', '13');
    expect(screen.getByTestId('map-container')).toHaveAttribute('data-min-zoom', '11');
    expect(JSON.parse(screen.getByTestId('map-container').dataset.bounds)).toEqual(MAP_BOUNDS);
    expect(screen.getByTestId('tile-layer')).toHaveAttribute(
      'data-url',
      'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png'
    );
  });

  it('renders origin and destination markers', () => {
    render(
      <MapView
        activePoint="destination"
        destination={{ lat: 41.66, lng: -0.88, source: 'map' }}
        onSelectPoint={jest.fn()}
        origin={{ lat: 41.65, lng: -0.89, source: 'map' }}
      />
    );

    expect(screen.getAllByTestId('marker')).toHaveLength(2);
    expect(screen.getAllByText('Origen')).toHaveLength(2);
    expect(screen.getAllByText('Destino')).toHaveLength(2);
    expect(screen.getByText('Toca el mapa para fijar el destino.')).toBeInTheDocument();
  });

  it('renders the route geometry received from the backend', () => {
    render(
      <MapView
        fastestRoute={{
          geometry: {
            type: 'LineString',
            coordinates: [
              [-0.89, 41.65],
              [-0.88, 41.66],
            ],
          },
        }}
      />
    );

    expect(screen.getByTestId('route-line')).toHaveAttribute(
      'data-positions',
      JSON.stringify([
        [41.65, -0.89],
        [41.66, -0.88],
      ])
    );
  });

  it('opens the 3D view on the route, at the date and time of the sun, and closes it', async () => {
    const fastestRoute = {
      geometry: {
        type: 'LineString',
        coordinates: [
          [-0.89, 41.64],
          [-0.88, 41.65],
          [-0.87, 41.66],
        ],
      },
    };
    render(<MapView fastestRoute={fastestRoute} solarDate="2026-07-15" solarTime="19:00" />);

    fireEvent.click(screen.getByRole('button', { name: 'Ver en 3D el sol y las sombras' }));

    const view = await screen.findByTestId('map3d');
    expect(view).toHaveAttribute('data-center', '41.65,-0.88');
    expect(view).toHaveAttribute('data-when', '2026-07-15 19:00');
    expect(view).toHaveAttribute('data-route', 'yes');
    fireEvent.click(screen.getByRole('button', { name: 'Cerrar vista 3D' }));
    expect(screen.queryByTestId('map3d')).not.toBeInTheDocument();
  });

  it('paints the route by wind only after the wind button is pressed', () => {
    const fastestRoute = {
      geometry: {
        type: 'LineString',
        coordinates: [
          [-0.89, 41.64],
          [-0.88, 41.65],
          [-0.87, 41.66],
        ],
      },
      windStretches: [
        { from: 0, to: 1, exposure: 0 },
        { from: 1, to: 2, exposure: 60 },
      ],
    };
    const { rerender } = render(<MapView fastestRoute={fastestRoute} />);
    // Without «Evitar el viento» there is no button.
    expect(screen.queryByRole('button', { name: 'Pintar la ruta según el viento' })).toBeNull();

    rerender(<MapView fastestRoute={fastestRoute} showWind />);
    const button = screen.getByRole('button', { name: 'Pintar la ruta según el viento' });
    expect(button).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getAllByTestId('route-line')).toHaveLength(1);

    fireEvent.click(button);
    expect(button).toHaveAttribute('aria-pressed', 'true');
    // The route, the white border and the two stretches.
    expect(screen.getAllByTestId('route-line')).toHaveLength(4);
    expect(screen.getByText(/resguardado/)).toBeInTheDocument();
  });

  it('paints both routes by wind, not only the one the system chose', () => {
    const line = (lng) => ({
      type: 'LineString',
      coordinates: [
        [-0.89, 41.64],
        [lng, 41.65],
      ],
    });
    render(
      <MapView
        fastestRoute={{ geometry: line(-0.88), windStretches: [{ from: 0, to: 1, exposure: 60 }] }}
        shadedRoute={{ geometry: line(-0.87), windStretches: [{ from: 0, to: 1, exposure: 20 }] }}
        selectedRouteType="shaded"
        showWind
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Pintar la ruta según el viento' }));

    // Two routes, and for each one the white border and its stretch.
    expect(screen.getAllByTestId('route-line')).toHaveLength(6);
  });

  it('opens the guided assistant from a small button of the map column, above «3D» and the wind', () => {
    const open = jest.fn();
    const fastestRoute = {
      geometry: {
        type: 'LineString',
        coordinates: [
          [-0.89, 41.64],
          [-0.88, 41.65],
        ],
      },
      windStretches: [{ from: 0, to: 1, exposure: 60 }],
    };
    render(<MapView fastestRoute={fastestRoute} showWind onOpenGuidedAssistant={open} />);

    const button = screen.getByRole('button', { name: 'Te ayudo paso a paso' });
    // An icon: the name is for screen readers and the tooltip for the mouse.
    expect(button).toHaveAttribute('title', 'Te ayudo paso a paso');
    expect(button).toHaveTextContent('');
    expect(button).toHaveAttribute('data-tour', 'guided-assistant');
    fireEvent.click(button);
    expect(open).toHaveBeenCalledTimes(1);

    // One column: the assistant, «3D» and, right under it, the wind.
    const column = button.closest('.map-side-buttons');
    expect(
      [...column.querySelectorAll('button')].map((item) => item.getAttribute('aria-label'))
    ).toEqual([
      'Te ayudo paso a paso',
      'Ver en 3D el sol y las sombras',
      'Pintar la ruta según el viento',
    ]);
  });

  it('has no assistant button when it cannot be opened', () => {
    render(<MapView />);
    expect(screen.queryByRole('button', { name: 'Te ayudo paso a paso' })).toBeNull();
    expect(
      screen.getByRole('button', { name: 'Ver en 3D el sol y las sombras' })
    ).toBeInTheDocument();
  });
});
