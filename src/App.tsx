/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect } from 'react';
import {
  Dumbbell,
  Video,
  Image as ImageIcon,
  RefreshCw,
  CheckCircle2,
  Clock,
  Search,
  Filter,
  Plus,
  Edit3,
  Trash2,
  Play,
  Sparkles,
  UserCheck,
  Layers,
  Activity,
  FileText,
  ChevronRight,
  X,
  Check,
  AlertCircle,
  FolderSync,
  Share2,
  SlidersHorizontal,
  Info,
  FolderPlus,
  ExternalLink,
  ShieldCheck,
  ShieldAlert,
  Lock,
  Unlock
} from 'lucide-react';
import { initializeApp } from 'firebase/app';
import { getAuth, signInWithPopup, GoogleAuthProvider, onAuthStateChanged, User, signOut } from 'firebase/auth';

let auth: any = null;
try {
  // @ts-ignore
  import('../firebase-applet-config.json').then((config) => {
    const app = initializeApp(config.default || config);
    auth = getAuth(app);
  }).catch(() => {
    console.log('Firebase config not found, running standalone.');
  });
} catch (e) {
  console.log('Firebase init error:', e);
}

interface Source {
  id: string;
  name: string;
  folder_id: string;
  url: string;
  status: string; // 'Conectado', 'Aguardando autorização', 'Sem permissão', 'Erro de acesso', 'Sincronizado'
  file_count: number;
  last_synced_at: string;
}

interface Exercise {
  id: string;
  name: string;
  slug: string;
  description: string;
  category: string;
  primary_muscle: string;
  secondary_muscles: string;
  muscle_groups: string[];
  equipment: string;
  movement_pattern: string;
  joint_actions: string;
  execution_type: string;
  body_position: string;
  thumbnail_url: string;
  media_type: 'video' | 'image';
  drive_file_id: string;
  drive_file_url: string;
  source_id: string;
  ai_confidence: number;
  identification_status: string;
  validation_status: string;
  created_at: string;
}

interface WorkoutExercise {
  id: string;
  workout_id: string;
  exercise_id: string;
  name: string;
  category: string;
  primary_muscle: string;
  equipment: string;
  thumbnail_url: string;
  media_type: string;
  sets: number;
  reps: string;
  rest_seconds: number;
  notes: string;
  order_index: number;
}

interface Workout {
  id: string;
  name: string;
  description: string;
  exercises: WorkoutExercise[];
  created_at: string;
}

interface Stats {
  totalExercises: number;
  videoCount: number;
  imageCount: number;
  identifiedCount: number;
  pendingValidation: number;
  validatedCount: number;
  sourceCount: number;
  lastSync: string;
}

const CATEGORIES = [
  'Todos',
  'Peitoral',
  'Costas',
  'Ombros',
  'Bíceps',
  'Tríceps',
  'Quadríceps',
  'Posteriores de coxa',
  'Glúteos',
  'Core'
];

export default function App() {
  const [activeTab, setActiveTab] = useState<'library' | 'sources' | 'validation' | 'workouts'>('library');
  const [sources, setSources] = useState<Source[]>([]);
  const [exercises, setExercises] = useState<Exercise[]>([]);
  const [workouts, setWorkouts] = useState<Workout[]>([]);
  const [stats, setStats] = useState<Stats>({
    totalExercises: 0,
    videoCount: 0,
    imageCount: 0,
    identifiedCount: 0,
    pendingValidation: 0,
    validatedCount: 0,
    sourceCount: 0,
    lastSync: '-'
  });

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('Todos');
  const [selectedSource, setSelectedSource] = useState('Todos');
  const [selectedStatus, setSelectedStatus] = useState('Todos');
  
  const [smartQuery, setSmartQuery] = useState('');
  const [smartExplanation, setSmartExplanation] = useState('');
  const [isSmartSearching, setIsSmartSearching] = useState(false);

  const [selectedExercise, setSelectedExercise] = useState<Exercise | null>(null);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [editFormData, setEditFormData] = useState<Partial<Exercise>>({});

  const [isSyncing, setIsSyncing] = useState(false);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [user, setUser] = useState<User | null>(null);

  // New Source modal state
  const [isAddSourceOpen, setIsAddSourceOpen] = useState(false);
  const [newSourceName, setNewSourceName] = useState('');
  const [newSourceFolderId, setNewSourceFolderId] = useState('');

  // Workout Builder modal state
  const [isWorkoutModalOpen, setIsWorkoutModalOpen] = useState(false);
  const [targetWorkoutId, setTargetWorkoutId] = useState<string | null>(null);
  const [newWorkoutSets, setNewWorkoutSets] = useState(3);
  const [newWorkoutReps, setNewWorkoutReps] = useState('10-12');
  const [newWorkoutRest, setNewWorkoutRest] = useState(60);
  const [newWorkoutNotes, setNewWorkoutNotes] = useState('');
  const [newWorkoutName, setNewWorkoutName] = useState('');
  const [newWorkoutDesc, setNewWorkoutDesc] = useState('');
  const [isCreatingWorkout, setIsCreatingWorkout] = useState(false);

  useEffect(() => {
    fetchSources();
    fetchExercises();
    fetchStats();
    fetchWorkouts();

    if (auth) {
      onAuthStateChanged(auth, (currentUser) => {
        setUser(currentUser);
      });
    }
  }, []);

  const fetchSources = async () => {
    try {
      const res = await fetch('/api/sources');
      const data = await res.json();
      if (Array.isArray(data)) setSources(data);
    } catch (e) {
      console.error('Failed to fetch sources:', e);
    }
  };

  const fetchExercises = async () => {
    try {
      const res = await fetch(`/api/exercises?category=${encodeURIComponent(selectedCategory)}&source_id=${encodeURIComponent(selectedSource)}&search=${encodeURIComponent(searchQuery)}&status=${encodeURIComponent(selectedStatus)}`);
      const data = await res.json();
      if (Array.isArray(data)) setExercises(data);
    } catch (e) {
      console.error('Failed to fetch exercises:', e);
    }
  };

  const fetchStats = async () => {
    try {
      const res = await fetch('/api/exercises/stats');
      const data = await res.json();
      if (data) setStats(data);
    } catch (e) {
      console.error('Failed to fetch stats:', e);
    }
  };

  const fetchWorkouts = async () => {
    try {
      const res = await fetch('/api/workouts');
      const data = await res.json();
      if (Array.isArray(data)) setWorkouts(data);
    } catch (e) {
      console.error('Failed to fetch workouts:', e);
    }
  };

  useEffect(() => {
    fetchExercises();
  }, [selectedCategory, selectedSource, selectedStatus, searchQuery]);

  const handleGoogleSignIn = async () => {
    if (!auth) {
      alert('Autenticação Firebase não disponível neste ambiente.');
      return;
    }
    try {
      const provider = new GoogleAuthProvider();
      provider.addScope('https://www.googleapis.com/auth/drive.readonly');
      const result = await signInWithPopup(auth, provider);
      setUser(result.user);
      const credential = GoogleAuthProvider.credentialFromResult(result);
      if (credential?.accessToken) {
        setAccessToken(credential.accessToken);
        alert('Conta Google conectada com sucesso!');
        fetchSources();
      }
    } catch (err: any) {
      alert('Erro ao conectar conta Google: ' + err.message);
    }
  };

  const handleGoogleSignOut = async () => {
    if (!auth) return;
    try {
      await signOut(auth);
      setUser(null);
      setAccessToken(null);
      alert('Autorização revogada e conta desconectada.');
    } catch (err: any) {
      console.error('Sign out error:', err);
    }
  };

  const testSourceAccess = async (sourceId: string) => {
    try {
      const res = await fetch(`/api/sources/${sourceId}/test-access`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accessToken })
      });
      const data = await res.json();
      fetchSources();
      alert(`Status de Acesso: ${data.status} - ${data.message || 'Verificado com sucesso.'}`);
    } catch (err: any) {
      alert('Erro ao testar acesso: ' + err.message);
    }
  };

  const runSync = async (sourceId = 'all') => {
    setIsSyncing(true);
    try {
      const res = await fetch('/api/drive/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accessToken, sourceId })
      });
      const data = await res.json();
      fetchExercises();
      fetchStats();
      fetchSources();
      alert(`Sincronização concluída! ${data.importedCount} novos itens importados.`);
    } catch (err: any) {
      alert('Erro na sincronização: ' + err.message);
    } finally {
      setIsSyncing(false);
    }
  };

  const addSource = async () => {
    if (!newSourceName || !newSourceFolderId) return;
    try {
      await fetch('/api/sources', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: newSourceName, folder_id: newSourceFolderId })
      });
      setNewSourceName('');
      setNewSourceFolderId('');
      setIsAddSourceOpen(false);
      fetchSources();
      fetchStats();
    } catch (err: any) {
      alert('Erro ao cadastrar pasta: ' + err.message);
    }
  };

  const runSmartSearch = async () => {
    if (!smartQuery.trim()) return;
    setIsSmartSearching(true);
    try {
      const res = await fetch('/api/ai/smart-search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: smartQuery })
      });
      const data = await res.json();
      if (data.matchingIds) {
        setSmartExplanation(data.explanation || '');
        const filtered = exercises.filter(e => data.matchingIds.includes(e.id));
        setExercises(filtered);
      }
    } catch (err) {
      console.error('Smart search error:', err);
    } finally {
      setIsSmartSearching(false);
    }
  };

  const validateExercise = async (id: string, status: string) => {
    try {
      await fetch(`/api/exercises/${id}/validate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ validation_status: status })
      });
      fetchExercises();
      fetchStats();
      if (selectedExercise && selectedExercise.id === id) {
        setSelectedExercise({ ...selectedExercise, validation_status: status });
      }
    } catch (err) {
      console.error('Validation error:', err);
    }
  };

  const handleSaveEdit = async () => {
    if (!editFormData.id) return;
    try {
      await fetch(`/api/exercises/${editFormData.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(editFormData)
      });
      setIsEditModalOpen(false);
      fetchExercises();
      fetchStats();
      if (selectedExercise && selectedExercise.id === editFormData.id) {
        setSelectedExercise({ ...selectedExercise, ...editFormData } as Exercise);
      }
    } catch (err) {
      console.error('Save error:', err);
    }
  };

  const addExerciseToWorkout = async () => {
    if (!targetWorkoutId || !selectedExercise) return;
    try {
      await fetch(`/api/workouts/${targetWorkoutId}/exercises`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          exercise_id: selectedExercise.id,
          sets: newWorkoutSets,
          reps: newWorkoutReps,
          rest_seconds: newWorkoutRest,
          notes: newWorkoutNotes,
          order_index: 99
        })
      });
      setIsWorkoutModalOpen(false);
      fetchWorkouts();
      alert('Exercício adicionado à ficha de treino com sucesso!');
    } catch (err) {
      console.error('Add workout error:', err);
    }
  };

  const createWorkoutRoutine = async () => {
    if (!newWorkoutName.trim()) return;
    try {
      await fetch('/api/workouts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: newWorkoutName, description: newWorkoutDesc })
      });
      setNewWorkoutName('');
      setNewWorkoutDesc('');
      setIsCreatingWorkout(false);
      fetchWorkouts();
    } catch (err) {
      console.error('Workout create error:', err);
    }
  };

  const deleteWorkoutRoutine = async (id: string) => {
    if (!confirm('Deseja excluir esta ficha?')) return;
    try {
      await fetch(`/api/workouts/${id}`, { method: 'DELETE' });
      fetchWorkouts();
    } catch (err) {
      console.error('Delete workout error:', err);
    }
  };

  const removeWorkoutExercise = async (workoutId: string, itemId: string) => {
    try {
      await fetch(`/api/workouts/${workoutId}/exercises/${itemId}`, { method: 'DELETE' });
      fetchWorkouts();
    } catch (err) {
      console.error('Remove error:', err);
    }
  };

  const getStatusBadge = (status: string) => {
    switch (status) {
      case 'Conectado':
        return <span className="bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 text-[10px] px-2 py-0.5 rounded-full flex items-center gap-1"><ShieldCheck className="w-3 h-3" /> Conectado</span>;
      case 'Sincronizado':
        return <span className="bg-blue-500/20 text-blue-400 border border-blue-500/30 text-[10px] px-2 py-0.5 rounded-full flex items-center gap-1"><CheckCircle2 className="w-3 h-3" /> Sincronizado</span>;
      case 'Aguardando autorização':
        return <span className="bg-amber-500/20 text-amber-400 border border-amber-500/30 text-[10px] px-2 py-0.5 rounded-full flex items-center gap-1"><Clock className="w-3 h-3" /> Aguardando autorização</span>;
      case 'Sem permissão':
        return <span className="bg-red-500/20 text-red-400 border border-red-500/30 text-[10px] px-2 py-0.5 rounded-full flex items-center gap-1"><ShieldAlert className="w-3 h-3" /> Sem permissão (Solicitar Acesso)</span>;
      default:
        return <span className="bg-slate-800 text-slate-300 border border-slate-700 text-[10px] px-2 py-0.5 rounded-full">{status}</span>;
    }
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col font-sans max-w-md mx-auto md:max-w-none">
      {/* Top Mobile-First Header */}
      <header className="bg-slate-900 border-b border-slate-800 sticky top-0 z-30 shadow-md">
        <div className="max-w-7xl mx-auto px-4 py-3 flex flex-col md:flex-row justify-between items-center gap-3">
          <div className="flex items-center gap-3 w-full md:w-auto justify-between md:justify-start">
            <div className="flex items-center gap-3">
              <div className="bg-gradient-to-tr from-cyan-500 to-blue-600 p-2.5 rounded-xl shadow-lg shadow-cyan-500/20">
                <Dumbbell className="w-6 h-6 text-white" />
              </div>
              <div>
                <h1 className="text-lg md:text-xl font-bold tracking-tight text-white flex items-center gap-2">
                  Biblioteca Inteligente
                  <span className="text-[10px] bg-cyan-500/20 text-cyan-400 px-2 py-0.5 rounded-full border border-cyan-500/30">Auth Drive</span>
                </h1>
                <p className="text-xs text-slate-400">Gerenciamento de Pastas & Permissões</p>
              </div>
            </div>

            <button
              onClick={() => runSync('all')}
              disabled={isSyncing}
              className="md:hidden bg-cyan-600 p-2 rounded-xl text-white shadow"
            >
              <RefreshCw className={`w-5 h-5 ${isSyncing ? 'animate-spin' : ''}`} />
            </button>
          </div>

          <div className="hidden md:flex items-center gap-3">
            {user ? (
              <div className="flex items-center gap-3 bg-slate-800 px-3.5 py-1.5 rounded-full border border-slate-700 text-xs">
                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse"></span>
                <span className="text-slate-300 font-medium">{user.displayName || user.email}</span>
                <button onClick={handleGoogleSignOut} className="text-red-400 hover:text-red-300 ml-2 font-semibold">Revogar</button>
              </div>
            ) : (
              <button
                onClick={handleGoogleSignIn}
                className="flex items-center gap-2 bg-white text-slate-900 hover:bg-slate-100 px-3.5 py-1.5 rounded-full text-xs font-semibold shadow transition"
              >
                <svg className="w-4 h-4" viewBox="0 0 24 24">
                  <path fill="#4285F4" d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.66-5.17 3.66-9.17z"/>
                  <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.95H1.2v3.15C3.18 21.31 7.23 24 12 24z"/>
                  <path fill="#FBBC05" d="M5.28 14.25c-.25-.72-.38-1.49-.38-2.25s.13-1.53.38-2.25V6.6H1.2C.44 8.13 0 9.87 0 12s.44 3.87 1.2 5.4l4.08-3.15z"/>
                  <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.23 0 3.18 2.69 1.2 6.6l4.08 3.15c.95-2.84 3.6-4.95 6.72-4.95z"/>
                </svg>
                Conectar Conta Google (OAuth 2.0)
              </button>
            )}

            <button
              onClick={() => runSync('all')}
              disabled={isSyncing}
              className="flex items-center gap-1.5 bg-cyan-600 hover:bg-cyan-500 text-white px-3.5 py-1.5 rounded-lg text-xs font-semibold shadow transition disabled:opacity-50"
            >
              <FolderSync className={`w-4 h-4 ${isSyncing ? 'animate-spin' : ''}`} />
              {isSyncing ? 'Sincronizando...' : 'Sincronizar Todas'}
            </button>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="bg-slate-900 border-t border-slate-800 px-2 flex justify-around md:justify-start md:gap-6 text-xs">
          <button
            onClick={() => setActiveTab('library')}
            className={`py-3 px-3 border-b-2 font-medium flex flex-col md:flex-row items-center gap-1 md:gap-2 transition ${activeTab === 'library' ? 'border-cyan-400 text-cyan-400' : 'border-transparent text-slate-400 hover:text-slate-200'}`}
          >
            <Dumbbell className="w-4 h-4" />
            <span>Biblioteca</span>
          </button>
          <button
            onClick={() => setActiveTab('sources')}
            className={`py-3 px-3 border-b-2 font-medium flex flex-col md:flex-row items-center gap-1 md:gap-2 transition ${activeTab === 'sources' ? 'border-cyan-400 text-cyan-400' : 'border-transparent text-slate-400 hover:text-slate-200'}`}
          >
            <FolderSync className="w-4 h-4" />
            <span>Fontes & Permissões</span>
            <span className="bg-slate-800 text-slate-300 text-[10px] px-1.5 py-0.2 rounded-full">{stats.sourceCount}</span>
          </button>
          <button
            onClick={() => setActiveTab('validation')}
            className={`py-3 px-3 border-b-2 font-medium flex flex-col md:flex-row items-center gap-1 md:gap-2 transition ${activeTab === 'validation' ? 'border-cyan-400 text-cyan-400' : 'border-transparent text-slate-400 hover:text-slate-200'}`}
          >
            <UserCheck className="w-4 h-4" />
            <span>Revisão</span>
            {stats.pendingValidation > 0 && (
              <span className="bg-amber-500/20 text-amber-400 text-[10px] px-1.5 py-0.2 rounded-full border border-amber-500/30">
                {stats.pendingValidation}
              </span>
            )}
          </button>
          <button
            onClick={() => setActiveTab('workouts')}
            className={`py-3 px-3 border-b-2 font-medium flex flex-col md:flex-row items-center gap-1 md:gap-2 transition ${activeTab === 'workouts' ? 'border-cyan-400 text-cyan-400' : 'border-transparent text-slate-400 hover:text-slate-200'}`}
          >
            <Layers className="w-4 h-4" />
            <span>Fichas</span>
          </button>
        </div>
      </header>

      {/* Main Content Area */}
      <main className="flex-1 max-w-7xl w-full mx-auto p-4 md:p-6 pb-20">
        {/* TAB 1: LIBRARY */}
        {activeTab === 'library' && (
          <div className="space-y-5">
            {/* Stats Overview */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-3.5 flex items-center gap-3">
                <div className="bg-blue-500/10 text-blue-400 p-2.5 rounded-xl border border-blue-500/20">
                  <Dumbbell className="w-5 h-5" />
                </div>
                <div>
                  <p className="text-[10px] text-slate-400 font-medium">Total Exercícios</p>
                  <h3 className="text-xl font-bold text-white">{stats.totalExercises}</h3>
                </div>
              </div>
              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-3.5 flex items-center gap-3">
                <div className="bg-cyan-500/10 text-cyan-400 p-2.5 rounded-xl border border-cyan-500/20">
                  <Video className="w-5 h-5" />
                </div>
                <div>
                  <p className="text-[10px] text-slate-400 font-medium">Vídeos Disponíveis</p>
                  <h3 className="text-xl font-bold text-white">{stats.videoCount}</h3>
                </div>
              </div>
              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-3.5 flex items-center gap-3">
                <div className="bg-purple-500/10 text-purple-400 p-2.5 rounded-xl border border-purple-500/20">
                  <ImageIcon className="w-5 h-5" />
                </div>
                <div>
                  <p className="text-[10px] text-slate-400 font-medium">Imagens / GIFs</p>
                  <h3 className="text-xl font-bold text-white">{stats.imageCount}</h3>
                </div>
              </div>
              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-3.5 flex items-center gap-3">
                <div className="bg-amber-500/10 text-amber-400 p-2.5 rounded-xl border border-amber-500/20">
                  <Clock className="w-5 h-5" />
                </div>
                <div>
                  <p className="text-[10px] text-slate-400 font-medium">Aguardando Revisão</p>
                  <h3 className="text-xl font-bold text-white">{stats.pendingValidation}</h3>
                </div>
              </div>
            </div>

            {/* Smart Search Bar */}
            <div className="bg-gradient-to-r from-slate-900 via-blue-950/40 to-slate-900 border border-slate-800 rounded-2xl p-4 shadow-lg">
              <div className="flex flex-col md:flex-row gap-2.5">
                <div className="relative flex-1">
                  <span className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-cyan-400">
                    <Sparkles className="w-4 h-4" />
                  </span>
                  <input
                    type="text"
                    value={smartQuery}
                    onChange={(e) => setSmartQuery(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && runSmartSearch()}
                    placeholder="Busca Inteligente (Ex: 'Exercícios para peito superior', 'Com halteres')..."
                    className="w-full bg-slate-950/90 border border-slate-700/80 rounded-xl pl-9 pr-3 py-2.5 text-xs md:text-sm text-white placeholder-slate-400 focus:outline-none focus:border-cyan-500"
                  />
                </div>
                <button
                  onClick={runSmartSearch}
                  disabled={isSmartSearching}
                  className="bg-cyan-600 hover:bg-cyan-500 text-white font-medium px-4 py-2.5 rounded-xl text-xs transition flex items-center justify-center gap-2 disabled:opacity-50"
                >
                  {isSmartSearching ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
                  Pesquisar IA
                </button>
              </div>
              {smartExplanation && (
                <div className="mt-2.5 bg-cyan-950/50 border border-cyan-800/40 text-cyan-300 px-3 py-2 rounded-xl text-xs flex items-center justify-between">
                  <span>💡 <strong>IA:</strong> {smartExplanation}</span>
                  <button onClick={() => { setSmartQuery(''); setSmartExplanation(''); fetchExercises(); }} className="text-cyan-400 underline text-[11px]">Limpar</button>
                </div>
              )}
            </div>

            {/* Filters */}
            <div className="flex flex-col md:flex-row gap-2.5">
              <div className="relative flex-1">
                <span className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
                  <Search className="w-4 h-4" />
                </span>
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Pesquisar por nome ou músculo..."
                  className="w-full bg-slate-900 border border-slate-800 rounded-xl pl-9 pr-3 py-2.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-cyan-500"
                />
              </div>

              <div className="flex gap-2">
                <select
                  value={selectedSource}
                  onChange={(e) => setSelectedSource(e.target.value)}
                  className="bg-slate-900 border border-slate-800 rounded-xl px-3 py-2.5 text-xs text-slate-300 focus:outline-none focus:border-cyan-500 flex-1 md:flex-none"
                >
                  <option value="Todos">Todas as Fontes Drive</option>
                  {sources.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>

                <select
                  value={selectedStatus}
                  onChange={(e) => setSelectedStatus(e.target.value)}
                  className="bg-slate-900 border border-slate-800 rounded-xl px-3 py-2.5 text-xs text-slate-300 focus:outline-none focus:border-cyan-500 flex-1 md:flex-none"
                >
                  <option value="Todos">Status: Todos</option>
                  <option value="Validado">Validados</option>
                  <option value="Aguardando validação">Aguardando Validação</option>
                </select>
              </div>
            </div>

            {/* Category Pills */}
            <div className="flex gap-2 overflow-x-auto pb-2 scrollbar-none">
              {CATEGORIES.map((cat) => (
                <button
                  key={cat}
                  onClick={() => setSelectedCategory(cat)}
                  className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap transition shadow-sm ${selectedCategory === cat ? 'bg-cyan-600 text-white shadow-cyan-600/20' : 'bg-slate-900 border border-slate-800 text-slate-400 hover:text-white'}`}
                >
                  {cat}
                </button>
              ))}
            </div>

            {/* Exercises Cards Grid */}
            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3">
              {exercises.map((ex) => (
                <div
                  key={ex.id}
                  onClick={() => setSelectedExercise(ex)}
                  className="bg-slate-900 border border-slate-800 hover:border-cyan-500/50 rounded-2xl overflow-hidden shadow group cursor-pointer flex flex-col"
                >
                  <div className="relative aspect-video bg-slate-950 overflow-hidden">
                    <img
                      src={ex.thumbnail_url}
                      alt={ex.name}
                      className="w-full h-full object-cover group-hover:scale-105 transition duration-500 opacity-90"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-slate-950/90 via-transparent to-transparent"></div>
                    
                    <div className="absolute top-2 left-2 flex gap-1">
                      <span className="bg-slate-900/80 backdrop-blur-md text-cyan-300 border border-cyan-500/30 text-[9px] font-bold px-1.5 py-0.5 rounded">
                        {ex.category}
                      </span>
                    </div>

                    <div className="absolute top-2 right-2">
                      {ex.media_type === 'image' ? (
                        <span className="bg-purple-500/20 text-purple-300 border border-purple-500/30 p-1 rounded backdrop-blur-md block">
                          <ImageIcon className="w-3 h-3" />
                        </span>
                      ) : (
                        <span className="bg-blue-500/20 text-blue-300 border border-blue-500/30 p-1 rounded backdrop-blur-md block">
                          <Video className="w-3 h-3" />
                        </span>
                      )}
                    </div>

                    <div className="absolute bottom-2 left-2 right-2 flex justify-between items-center text-[10px] text-slate-300">
                      <span className="bg-slate-900/80 px-1.5 py-0.5 rounded truncate max-w-[100px] border border-slate-700">
                        {ex.equipment}
                      </span>
                      {ex.validation_status === 'Validado' && (
                        <span className="text-emerald-400 font-bold">✓</span>
                      )}
                    </div>
                  </div>

                  <div className="p-3 flex-1 flex flex-col justify-between">
                    <div>
                      <h3 className="font-bold text-white text-xs md:text-sm group-hover:text-cyan-400 transition line-clamp-1">{ex.name}</h3>
                      <p className="text-[11px] text-slate-400 mt-0.5 line-clamp-1">{ex.primary_muscle}</p>
                    </div>

                    <div className="mt-2 pt-2 border-t border-slate-800/80 flex items-center justify-between text-[10px] text-slate-400">
                      <span className="text-cyan-400 font-medium">IA {(ex.ai_confidence * 100).toFixed(0)}%</span>
                      <ChevronRight className="w-3.5 h-3.5 text-slate-500 group-hover:text-cyan-400" />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* TAB 2: SOURCES & PERMISSIONS */}
        {activeTab === 'sources' && (
          <div className="space-y-6 max-w-4xl mx-auto">
            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 md:p-6 space-y-6">
              <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-3">
                <div>
                  <h2 className="text-lg md:text-xl font-bold text-white flex items-center gap-2">
                    <FolderSync className="w-5 h-5 text-cyan-400" />
                    Gerenciamento de Acesso e Pastas (Google Drive)
                  </h2>
                  <p className="text-xs text-slate-400 mt-1">Conecte sua conta Google via OAuth 2.0 e valide as permissões de leitura das pastas compartilhadas.</p>
                </div>
                <div className="flex gap-2 w-full md:w-auto">
                  <button
                    onClick={() => setIsAddSourceOpen(true)}
                    className="bg-slate-800 hover:bg-slate-700 text-slate-200 px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition"
                  >
                    <FolderPlus className="w-4 h-4" /> Cadastrar Pasta
                  </button>
                  <button
                    onClick={() => runSync('all')}
                    disabled={isSyncing}
                    className="bg-cyan-600 hover:bg-cyan-500 text-white px-4 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 transition disabled:opacity-50 shadow"
                  >
                    <RefreshCw className={`w-4 h-4 ${isSyncing ? 'animate-spin' : ''}`} />
                    Sincronizar Todas
                  </button>
                </div>
              </div>

              {/* Auth status banner */}
              <div className="bg-slate-950 border border-slate-800 rounded-xl p-4 flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className={`p-2.5 rounded-xl ${user ? 'bg-emerald-500/20 text-emerald-400' : 'bg-amber-500/20 text-amber-400'}`}>
                    {user ? <Unlock className="w-5 h-5" /> : <Lock className="w-5 h-5" />}
                  </div>
                  <div>
                    <h4 className="font-bold text-white text-xs md:text-sm">
                      {user ? `Conta Conectada: ${user.email}` : 'Nenhuma Conta Google Conectada'}
                    </h4>
                    <p className="text-[11px] text-slate-400">
                      {user ? 'Autorização OAuth 2.0 ativa com escopo de leitura do Drive.' : 'Necessário autenticar para validar permissões de acesso às pastas.'}
                    </p>
                  </div>
                </div>

                <div>
                  {user ? (
                    <button
                      onClick={handleGoogleSignOut}
                      className="bg-red-500/20 hover:bg-red-500/30 text-red-400 border border-red-500/30 px-3 py-2 rounded-xl text-xs font-semibold transition"
                    >
                      Revogar Autorização
                    </button>
                  ) : (
                    <button
                      onClick={handleGoogleSignIn}
                      className="bg-white text-slate-900 hover:bg-slate-100 px-3.5 py-2 rounded-xl text-xs font-semibold shadow transition"
                    >
                      Conectar Conta
                    </button>
                  )}
                </div>
              </div>

              {isAddSourceOpen && (
                <div className="bg-slate-950 border border-cyan-500/40 rounded-xl p-4 space-y-3">
                  <h3 className="text-xs font-bold text-white">Cadastrar Nova Pasta do Google Drive</h3>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <input
                      type="text"
                      value={newSourceName}
                      onChange={(e) => setNewSourceName(e.target.value)}
                      placeholder="Nome da Fonte (Ex: Treinos Avançados)"
                      className="bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white"
                    />
                    <input
                      type="text"
                      value={newSourceFolderId}
                      onChange={(e) => setNewSourceFolderId(e.target.value)}
                      placeholder="ID da Pasta do Google Drive"
                      className="bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white"
                    />
                  </div>
                  <div className="flex justify-end gap-2">
                    <button onClick={() => setIsAddSourceOpen(false)} className="bg-slate-800 text-slate-300 px-3 py-1.5 rounded-xl text-xs">Cancelar</button>
                    <button onClick={addSource} className="bg-cyan-600 text-white px-3 py-1.5 rounded-xl text-xs font-semibold">Salvar Pasta</button>
                  </div>
                </div>
              )}

              {/* Sources List with Status Indicators */}
              <div className="space-y-4">
                {sources.map(src => (
                  <div key={src.id} className="bg-slate-950 border border-slate-800 rounded-2xl p-4 flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
                    <div className="space-y-1.5">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="font-bold text-white text-sm">{src.name}</h3>
                        {getStatusBadge(src.status)}
                      </div>
                      <p className="text-xs text-slate-400 font-mono">ID: {src.folder_id}</p>
                      <div className="flex items-center gap-3 text-xs">
                        <a href={src.url} target="_blank" rel="noreferrer" className="text-cyan-400 hover:underline flex items-center gap-1">
                          Abrir Pasta <ExternalLink className="w-3 h-3" />
                        </a>
                        {src.status === 'Sem permissão' && (
                          <a href={src.url} target="_blank" rel="noreferrer" className="text-amber-400 font-semibold hover:underline">
                            Solicitar Acesso ao Proprietário
                          </a>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-3 w-full md:w-auto justify-between md:justify-end">
                      <div className="text-right">
                        <span className="text-[10px] text-slate-400 block">Itens: {src.file_count}</span>
                        <span className="text-[10px] text-slate-500 block">Leitura protegida</span>
                      </div>
                      <div className="flex gap-2">
                        <button
                          onClick={() => testSourceAccess(src.id)}
                          className="bg-slate-800 hover:bg-slate-700 text-slate-200 px-3 py-2 rounded-xl text-xs font-medium transition"
                        >
                          Validar Acesso
                        </button>
                        <button
                          onClick={() => runSync(src.id)}
                          disabled={isSyncing}
                          className="bg-cyan-600 hover:bg-cyan-500 text-white px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition"
                        >
                          <RefreshCw className="w-3.5 h-3.5" /> Sincronizar
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* TAB 3: VALIDATION */}
        {activeTab === 'validation' && (
          <div className="space-y-4">
            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5">
              <div className="flex justify-between items-center mb-4">
                <div>
                  <h2 className="text-base font-bold text-white flex items-center gap-2">
                    <UserCheck className="w-4 h-4 text-cyan-400" />
                    Validação Humana
                  </h2>
                  <p className="text-[11px] text-slate-400">Revise e aprove as classificações da IA.</p>
                </div>
                <span className="bg-amber-500/10 border border-amber-500/20 text-amber-400 text-xs px-2.5 py-1 rounded-xl">
                  {stats.pendingValidation} Pendentes
                </span>
              </div>

              <div className="space-y-3">
                {exercises.filter(e => e.validation_status !== 'Validado').map(ex => (
                  <div key={ex.id} className="bg-slate-950 border border-slate-800 rounded-xl p-3 flex flex-col md:flex-row gap-3 items-center justify-between">
                    <div className="flex items-center gap-3 w-full md:w-auto">
                      <img src={ex.thumbnail_url} alt="" className="w-20 h-14 object-cover rounded-lg border border-slate-800" />
                      <div>
                        <h4 className="font-bold text-white text-xs">{ex.name}</h4>
                        <p className="text-[10px] text-slate-400 mt-0.5">
                          {ex.category} • {ex.primary_muscle} • <span className="text-cyan-400">IA: {(ex.ai_confidence * 100).toFixed(0)}%</span>
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 w-full md:w-auto justify-end">
                      <button
                        onClick={() => { setSelectedExercise(ex); setEditFormData(ex); setIsEditModalOpen(true); }}
                        className="bg-slate-800 text-slate-200 px-2.5 py-1.5 rounded-lg text-xs"
                      >
                        Editar
                      </button>
                      <button
                        onClick={() => validateExercise(ex.id, 'Validado')}
                        className="bg-emerald-600 hover:bg-emerald-500 text-white px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1 shadow"
                      >
                        <Check className="w-3.5 h-3.5" /> Aprovar
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* TAB 4: WORKOUTS */}
        {activeTab === 'workouts' && (
          <div className="space-y-5">
            <div className="flex justify-between items-center">
              <div>
                <h2 className="text-base font-bold text-white flex items-center gap-2">
                  <Layers className="w-4 h-4 text-cyan-400" />
                  Fichas de Treino
                </h2>
                <p className="text-[11px] text-slate-400">Monte treinos com os exercícios da biblioteca.</p>
              </div>
              <button
                onClick={() => setIsCreatingWorkout(true)}
                className="bg-cyan-600 text-white px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 shadow"
              >
                <Plus className="w-3.5 h-3.5" /> Nova Ficha
              </button>
            </div>

            <div className="space-y-4">
              {workouts.map(workout => (
                <div key={workout.id} className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-3 shadow">
                  <div className="flex justify-between items-start">
                    <div>
                      <h3 className="font-bold text-white text-sm">{workout.name}</h3>
                      <p className="text-[11px] text-slate-400">{workout.description}</p>
                    </div>
                    <button onClick={() => deleteWorkoutRoutine(workout.id)} className="text-slate-500 hover:text-red-400">
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="space-y-2">
                    {workout.exercises.map((item, idx) => (
                      <div key={item.id} className="bg-slate-950 border border-slate-800 rounded-xl p-2.5 flex items-center justify-between text-xs">
                        <div>
                          <span className="text-cyan-400 font-bold mr-2">#{idx + 1}</span>
                          <span className="text-white font-medium">{item.name}</span>
                          <span className="text-slate-400 text-[10px] block mt-0.5">{item.sets} séries × {item.reps} reps | {item.equipment}</span>
                        </div>
                        <button onClick={() => removeWorkoutExercise(workout.id, item.id)} className="text-slate-500 hover:text-red-400">
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    ))}
                  </div>

                  <div className="pt-2 border-t border-slate-800 flex justify-between items-center text-xs">
                    <span className="text-slate-400">{workout.exercises.length} exercício(s)</span>
                    <button
                      onClick={() => { setTargetWorkoutId(workout.id); setIsWorkoutModalOpen(true); }}
                      className="bg-cyan-600/20 text-cyan-300 border border-cyan-500/30 px-3 py-1.5 rounded-xl text-xs font-medium flex items-center gap-1"
                    >
                      <Plus className="w-3.5 h-3.5" /> Adicionar da Biblioteca
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </main>

      {/* EXERCISE DETAIL MODAL */}
      {selectedExercise && !isEditModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-3xl max-w-lg w-full max-h-[90vh] overflow-y-auto shadow-2xl flex flex-col">
            <div className="relative aspect-video bg-slate-950">
              <img src={selectedExercise.thumbnail_url} alt="" className="w-full h-full object-cover opacity-90" />
              <button
                onClick={() => setSelectedExercise(null)}
                className="absolute top-3 right-3 bg-slate-900/80 text-slate-300 p-2 rounded-full border border-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
              <div className="absolute bottom-3 left-3 right-3 flex justify-between items-end">
                <div>
                  <span className="bg-cyan-500/20 border border-cyan-500/40 text-cyan-300 text-[10px] px-2 py-0.5 rounded font-semibold">
                    {selectedExercise.category}
                  </span>
                  <h2 className="text-lg font-bold text-white mt-1">{selectedExercise.name}</h2>
                </div>
              </div>
            </div>

            <div className="p-5 space-y-4">
              <p className="text-xs text-slate-300 leading-relaxed">{selectedExercise.description}</p>

              <div className="grid grid-cols-2 gap-2.5 text-xs">
                <div className="bg-slate-950 p-2.5 rounded-xl border border-slate-800">
                  <span className="text-[10px] text-slate-400 block">Músculo Principal</span>
                  <strong className="text-white">{selectedExercise.primary_muscle}</strong>
                </div>
                <div className="bg-slate-950 p-2.5 rounded-xl border border-slate-800">
                  <span className="text-[10px] text-slate-400 block">Equipamento</span>
                  <strong className="text-cyan-400">{selectedExercise.equipment}</strong>
                </div>
              </div>

              <div className="flex gap-2 pt-2 border-t border-slate-800">
                <button
                  onClick={() => { setEditFormData(selectedExercise); setIsEditModalOpen(true); }}
                  className="bg-slate-800 text-slate-200 px-3 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5"
                >
                  <Edit3 className="w-3.5 h-3.5" /> Editar
                </button>
                <button
                  onClick={() => {
                    if (workouts.length === 0) {
                      alert('Crie uma ficha de treino primeiro.');
                      return;
                    }
                    setTargetWorkoutId(workouts[0].id);
                    setIsWorkoutModalOpen(true);
                  }}
                  className="bg-cyan-600 text-white px-3 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 ml-auto"
                >
                  <Plus className="w-3.5 h-3.5" /> Adicionar ao Treino
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* EDIT MODAL */}
      {isEditModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-3xl max-w-md w-full p-5 space-y-3">
            <h3 className="text-sm font-bold text-white">Editar Exercício</h3>
            <input
              type="text"
              value={editFormData.name || ''}
              onChange={(e) => setEditFormData({ ...editFormData, name: e.target.value })}
              className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white"
            />
            <input
              type="text"
              value={editFormData.primary_muscle || ''}
              onChange={(e) => setEditFormData({ ...editFormData, primary_muscle: e.target.value })}
              className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white"
            />
            <textarea
              value={editFormData.description || ''}
              onChange={(e) => setEditFormData({ ...editFormData, description: e.target.value })}
              rows={3}
              className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white resize-none"
            />
            <div className="flex justify-end gap-2">
              <button onClick={() => setIsEditModalOpen(false)} className="bg-slate-800 text-slate-300 px-3 py-1.5 rounded-xl text-xs">Cancelar</button>
              <button onClick={handleSaveEdit} className="bg-cyan-600 text-white px-3 py-1.5 rounded-xl text-xs font-semibold">Salvar</button>
            </div>
          </div>
        </div>
      )}

      {/* ADD TO WORKOUT MODAL */}
      {isWorkoutModalOpen && selectedExercise && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-3xl max-w-sm w-full p-5 space-y-3">
            <h3 className="text-sm font-bold text-white">Adicionar à Ficha</h3>
            <select
              value={targetWorkoutId || ''}
              onChange={(e) => setTargetWorkoutId(e.target.value)}
              className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white"
            >
              {workouts.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
            </select>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="number"
                value={newWorkoutSets}
                onChange={(e) => setNewWorkoutSets(Number(e.target.value))}
                placeholder="Séries"
                className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white"
              />
              <input
                type="text"
                value={newWorkoutReps}
                onChange={(e) => setNewWorkoutReps(e.target.value)}
                placeholder="Reps (ex: 10-12)"
                className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button onClick={() => setIsWorkoutModalOpen(false)} className="bg-slate-800 text-slate-300 px-3 py-1.5 rounded-xl text-xs">Cancelar</button>
              <button onClick={addExerciseToWorkout} className="bg-cyan-600 text-white px-3 py-1.5 rounded-xl text-xs font-semibold">Confirmar</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
