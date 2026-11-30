import { createRoot } from 'react-dom/client';
import { AuthGate } from '../../components/auth/auth-gate';

// Network responses belong to the isolated test server, including across reloads.
createRoot(document.getElementById('root')).render(<AuthGate />);
