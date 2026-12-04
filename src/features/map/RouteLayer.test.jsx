import { render, screen } from '@testing-library/react';

import { geometryToPositions, overlayPadding, RouteLayer } from './RouteLayer.jsx';

const box = (left, top, width, height) => ({
  getBoundingClientRect: () => ({
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
  }),
});

describe('overlayPadding', () => {
  test('deja libre la zona bajo el panel superior y la hoja inferior del móvil', () => {
    const map = box(0, 0, 390, 844);
    expect(overlayPadding(map, [box(8, 8, 330, 296), box(10, 520, 370, 314)])).toEqual({
      paddingTopLeft: [32, 336],
      paddingBottomRight: [32, 356],
    });
  });

  test('deja libre la zona a la derecha del panel lateral del escritorio', () => {
    const map = box(0, 0, 1366, 768);
    expect(overlayPadding(map, [box(20, 20, 432, 728), box(0, 0, 0, 0)])).toEqual({
      paddingTopLeft: [484, 32],
      paddingBottomRight: [32, 32],
    });
  });

  test('reserva siempre una parte del mapa para la ruta', () => {
    const map = box(0, 0, 400, 600);
    const { paddingTopLeft, paddingBottomRight } = overlayPadding(map, [
      box(0, 0, 400, 400),
      box(0, 300, 400, 300),
    ]);
    expect(paddingTopLeft[1] - 32 + (paddingBottomRight[1] - 32)).toBeCloseTo(450);
  });
});

const mockFitBounds = jest.fn();
// Like the real hook, it always returns the same map.
const mockMap = { fitBounds: mockFitBounds };

jest.mock('react-leaflet', () => ({
  Polyline: ({ interactive, pathOptions, positions }) => (
    <div
      data-interactive={String(interactive)}
      data-options={JSON.stringify(pathOptions)}
      data-positions={JSON.stringify(positions)}
      data-testid="route-line"
    />
  ),
  useMap: () => mockMap,
}));

describe('RouteLayer', () => {
  beforeEach(() => {
    mockFitBounds.mockClear();
  });

  test('convierte la geometría GeoJSON a coordenadas de Leaflet', () => {
    expect(
      geometryToPositions({
        type: 'LineString',
        coordinates: [
          [-0.8891, 41.6488],
          [-0.875, 41.656],
        ],
      })
    ).toEqual([
      [41.6488, -0.8891],
      [41.656, -0.875],
    ]);
  });

  test('dibuja la ruta rápida sola con trazo continuo y encuadra toda la geometría', () => {
    const geometry = {
      type: 'LineString',
      coordinates: [
        [-0.8891, 41.6488],
        [-0.882, 41.652],
        [-0.875, 41.656],
      ],
    };

    render(<RouteLayer fastestGeometry={geometry} />);

    const routeLine = screen.getByTestId('route-line');
    expect(JSON.parse(routeLine.dataset.positions)).toEqual([
      [41.6488, -0.8891],
      [41.652, -0.882],
      [41.656, -0.875],
    ]);
    const options = JSON.parse(routeLine.dataset.options);
    expect(options).toEqual(expect.objectContaining({ color: '#2faa73', weight: 5 }));
    expect(options.dashArray).toBeUndefined();
    expect(mockFitBounds).toHaveBeenCalledWith(
      JSON.parse(routeLine.dataset.positions),
      expect.objectContaining({ padding: [32, 32] })
    );
  });

  test('sustituye el trazado al recibir una ruta nueva', () => {
    const { rerender } = render(
      <RouteLayer
        fastestGeometry={{
          type: 'LineString',
          coordinates: [
            [-0.9, 41.64],
            [-0.89, 41.65],
          ],
        }}
      />
    );

    rerender(
      <RouteLayer
        fastestGeometry={{
          type: 'LineString',
          coordinates: [
            [-0.88, 41.66],
            [-0.87, 41.67],
          ],
        }}
      />
    );

    expect(screen.getAllByTestId('route-line')).toHaveLength(1);
    expect(JSON.parse(screen.getByTestId('route-line').dataset.positions)).toEqual([
      [41.66, -0.88],
      [41.67, -0.87],
    ]);
    expect(mockFitBounds).toHaveBeenLastCalledWith(
      [
        [41.66, -0.88],
        [41.67, -0.87],
      ],
      expect.any(Object)
    );
  });

  test('resalta y encuadra el tramo del paso elegido', () => {
    const geometry = {
      type: 'LineString',
      coordinates: [
        [-0.9, 41.64],
        [-0.89, 41.65],
        [-0.88, 41.66],
      ],
    };
    const { rerender } = render(<RouteLayer fastestGeometry={geometry} />);
    mockFitBounds.mockClear();

    const stepGeometry = { type: 'LineString', coordinates: geometry.coordinates.slice(1) };
    rerender(<RouteLayer fastestGeometry={geometry} selectedStepGeometry={stepGeometry} />);

    const lines = screen.getAllByTestId('route-line');
    expect(lines).toHaveLength(2);
    expect(JSON.parse(lines[1].dataset.options)).toMatchObject({ weight: 9 });
    expect(mockFitBounds).toHaveBeenCalledTimes(1);
    expect(mockFitBounds).toHaveBeenCalledWith(
      [
        [41.65, -0.89],
        [41.66, -0.88],
      ],
      expect.objectContaining({ maxZoom: 18 })
    );
  });

  test('centra el mapa en el punto final, sin línea que resaltar', () => {
    const geometry = {
      type: 'LineString',
      coordinates: [
        [-0.9, 41.64],
        [-0.89, 41.65],
      ],
    };
    const { rerender } = render(<RouteLayer fastestGeometry={geometry} />);
    mockFitBounds.mockClear();

    rerender(
      <RouteLayer
        fastestGeometry={geometry}
        selectedStepGeometry={{ type: 'LineString', coordinates: geometry.coordinates.slice(1) }}
      />
    );

    expect(screen.getAllByTestId('route-line')).toHaveLength(1);
    expect(mockFitBounds).toHaveBeenCalledWith([[41.65, -0.89]], expect.any(Object));
  });

  test('no dibuja una geometría inválida', () => {
    render(<RouteLayer fastestGeometry={{ type: 'Point', coordinates: [-0.8891, 41.6488] }} />);

    expect(screen.queryByTestId('route-line')).not.toBeInTheDocument();
    expect(mockFitBounds).not.toHaveBeenCalled();
  });

  test('diferencia y encuadra conjuntamente la ruta rápida y la sombreada', () => {
    render(
      <RouteLayer
        fastestGeometry={{
          type: 'LineString',
          coordinates: [
            [-0.9, 41.64],
            [-0.89, 41.65],
          ],
        }}
        shadedGeometry={{
          type: 'LineString',
          coordinates: [
            [-0.9, 41.64],
            [-0.88, 41.66],
          ],
        }}
        selectedRouteType="shaded"
      />
    );

    const lines = screen.getAllByTestId('route-line');
    expect(lines).toHaveLength(2);
    expect(JSON.parse(lines[0].dataset.options)).toMatchObject({
      dashArray: '8 7',
      opacity: 0.45,
    });
    expect(JSON.parse(lines[1].dataset.options)).toMatchObject({
      color: '#2faa73',
      weight: 6,
    });
    expect(mockFitBounds).toHaveBeenCalledWith(
      [
        [41.64, -0.9],
        [41.65, -0.89],
        [41.64, -0.9],
        [41.66, -0.88],
      ],
      expect.any(Object)
    );
  });

  test('con «Evitar el viento» pinta la ruta por tramos, de resguardado a viento de cara', () => {
    const geometry = {
      type: 'LineString',
      coordinates: [
        [-0.8891, 41.6488],
        [-0.882, 41.652],
        [-0.875, 41.656],
      ],
    };
    const stretches = [
      { from: 0, to: 1, exposure: 0 },
      { from: 1, to: 2, exposure: 100 },
    ];

    render(<RouteLayer fastestGeometry={geometry} fastestWindStretches={stretches} />);

    const colours = screen
      .getAllByTestId('route-line')
      .map((line) => JSON.parse(line.dataset.options).color);
    expect(colours).toEqual(['#2faa73', '#ffffff', 'rgb(159, 211, 240)', 'rgb(59, 31, 138)']);
  });

  test('con viento flojo no pinta tramos', () => {
    const geometry = {
      type: 'LineString',
      coordinates: [
        [-0.8891, 41.6488],
        [-0.875, 41.656],
      ],
    };

    render(
      <RouteLayer
        fastestGeometry={geometry}
        fastestWindStretches={[{ from: 0, to: 1, exposure: 0 }]}
      />
    );

    expect(screen.getAllByTestId('route-line')).toHaveLength(1);
  });

  test('con las dos rutas pinta las dos por viento, la más rápida discontinua y más fina', () => {
    const fastest = {
      type: 'LineString',
      coordinates: [
        [-0.8891, 41.6488],
        [-0.882, 41.652],
      ],
    };
    const shaded = {
      type: 'LineString',
      coordinates: [
        [-0.8891, 41.6488],
        [-0.885, 41.653],
      ],
    };

    render(
      <RouteLayer
        fastestGeometry={fastest}
        shadedGeometry={shaded}
        selectedRouteType="shaded"
        fastestWindStretches={[{ from: 0, to: 1, exposure: 100 }]}
        shadedWindStretches={[
          { from: 0, to: 1, exposure: 0 },
          { from: 0, to: 1, exposure: 50 },
        ]}
      />
    );

    const lines = screen
      .getAllByTestId('route-line')
      .map((line) => JSON.parse(line.dataset.options));
    const fastestWind = lines.find((line) => line.color === 'rgb(59, 31, 138)');
    const shadedWind = lines.find((line) => line.color === 'rgb(43, 123, 196)');
    expect(fastestWind).toMatchObject({ dashArray: '8 7', weight: 4 });
    expect(shadedWind.dashArray).toBeUndefined();
    expect(shadedWind.weight).toBe(6);
  });
});
