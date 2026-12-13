import 'reflect-metadata';
import { ArdorApplication } from '@venizia/ardor';
import { createRoot } from 'react-dom/client';
import { HashRouter } from 'react-router-dom';
import '../styles/base.css';
import '../styles/panes.css';
import '../styles/detail.css';
import '../styles/face.css';
import { BoardUiApplication } from './application.ts';
import { Board } from './board.tsx';

const root = document.getElementById('root');

if (root !== null && document.getElementById('board-data') !== null) {
  const application = new BoardUiApplication();

  await application.start();

  // A hash router: the page also opens as a file, where a path route has no server to answer it.
  createRoot(root).render(
    <HashRouter>
      <ArdorApplication
        container={application}
        suspense={null}
        routes={[{ path: '/', element: <Board />, layout: { use: false } }]}
      />
    </HashRouter>,
  );
}
