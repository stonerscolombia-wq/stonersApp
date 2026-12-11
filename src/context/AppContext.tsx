import React, { createContext, useContext, useState, useEffect } from 'react';
import { User, Task, SOPProcedure, KPIMetric, Goal, NotificationItem, ActivityLog, Department, SalesBudget, DailySale, Store } from '../types';
import { INITIAL_KPIS } from '../data/initialData';
import { 
  initAuth, 
  googleSignIn, 
  googleSignOut, 
  fetchRecentGmailMessages, 
  GmailMessageSummary 
} from '../lib/googleAuth';
import { User as FirebaseUser } from 'firebase/auth';
import { apiRequest, apiUrl, clearApiSessionToken, getApiSessionToken, setApiSessionToken } from '../lib/api';

type PersistedCollection = 'users' | 'tasks' | 'sops' | 'goals' | 'notifications' | 'activity_logs' | 'sales_budgets' | 'daily_sales' | 'stores';

interface BootstrapPayload {
  currentUser: User | null;
  users: User[];
  tasks: Task[];
  sops: SOPProcedure[];
  goals: Goal[];
  notifications: NotificationItem[];
  activity_logs: ActivityLog[];
  sales_budgets: SalesBudget[];
  daily_sales: DailySale[];
  stores: Store[];
}

interface AuthResponse {
  user: User;
  token: string;
}

interface AppContextType {
  currentUser: User;
  setCurrentUser: (user: User) => void;
  users: User[];
  hasRegisteredUsers: boolean;
  isAuthenticated: boolean;
  addUser: (user: Omit<User, 'id' | 'productivityScore' | 'tasksCompletedThisMonth' | 'lastActive'>) => void;
  setUserActive: (userId: string, active: boolean) => void;
  tasks: Task[];
  addTask: (task: Omit<Task, 'id' | 'code' | 'createdDate' | 'actualHours' | 'notes'>) => void;
  updateTask: (taskId: string, updates: Partial<Task>) => void;
  deleteTask: (taskId: string) => void;
  toggleSubtask: (taskId: string, subtaskId: string) => void;
  importTasksFromExcel: (newTasks: Task[]) => void;
  sops: SOPProcedure[];
  addSOP: (sop: Omit<SOPProcedure, 'id' | 'code' | 'lastUpdated' | 'acknowledgedBy'>) => void;
  acknowledgeSOP: (sopId: string) => void;
  kpis: KPIMetric[];
  goals: Goal[];
  addGoal: (goal: Omit<Goal, 'id' | 'progressPercentage' | 'status'>) => void;
  salesBudgets: SalesBudget[];
  addOrUpdateSalesBudget: (budget: Omit<SalesBudget, 'id'>) => void;
  deleteSalesBudget: (id: string) => void;
  dailySales: DailySale[];
  addDailySale: (sale: Omit<DailySale, 'id' | 'timestamp'>) => void;
  updateDailySale: (id: string, updates: Partial<DailySale>) => void;
  deleteDailySale: (id: string) => void;
  stores: Store[];
  addStore: (store: Omit<Store, 'id'>) => void;
  updateStore: (id: string, updates: Partial<Store>) => void;
  deleteStore: (id: string) => void;
  assignSellersToStore: (storeId: string, sellerIds: string[]) => void;
  notifications: NotificationItem[];
  unreadNotificationCount: number;
  markAsRead: (notifId: string) => void;
  markAllAsRead: () => void;
  activityLogs: ActivityLog[];
  theme: 'dark' | 'light';
  toggleTheme: () => void;
  activeTab: 'dashboard' | 'tasks' | 'sops' | 'kpis' | 'team' | 'exports' | 'supabase_cloud' | 'sales' | 'stores';
  setActiveTab: (tab: 'dashboard' | 'tasks' | 'sops' | 'kpis' | 'team' | 'exports' | 'supabase_cloud' | 'sales' | 'stores') => void;
  searchQuery: string;
  setSearchQuery: (query: string) => void;
  selectedDeptFilter: Department | 'all';
  setSelectedDeptFilter: (dept: Department | 'all') => void;
  isSyncing: boolean;
  soundEnabled: boolean;
  setSoundEnabled: (val: boolean) => void;

  // Google & Gmail Integration
  googleUser: FirebaseUser | null;
  googleAccessToken: string | null;
  isGoogleLoading: boolean;
  signInWithGoogle: () => Promise<User | null>;
  signInWithPin: (email: string, pin: string) => Promise<User>;
  signOutGoogle: () => Promise<void>;
  gmailMessages: GmailMessageSummary[];
  refreshGmailMessages: () => Promise<void>;
  isFetchingGmail: boolean;
}

const AppContext = createContext<AppContextType | undefined>(undefined);

const CLEAN_DATA_VERSION = 'postgresql-source-v2';
const DATA_STORAGE_KEYS = [
  'stoners_users',
  'stoners_active_user',
  'stoners_tasks',
  'stoners_sops',
  'stoners_notifications',
  'stoners_activities',
  'stoners_goals',
  'stoners_sales_budgets',
  'stoners_daily_sales',
  'stoners_stores',
];

const BOOTSTRAP_USER: User = {
  id: 'bootstrap-user',
  name: 'Configuración inicial',
  email: '',
  role: 'admin',
  department: 'admin',
  avatar: '',
  productivityScore: 0,
  tasksCompletedThisMonth: 0,
  lastActive: 'Pendiente de acceso',
  storeIds: [],
};

const clearLegacyDemoData = () => {
  if (localStorage.getItem('stoners_data_version') === CLEAN_DATA_VERSION) return;
  DATA_STORAGE_KEYS.forEach((key) => localStorage.removeItem(key));
  localStorage.setItem('stoners_data_version', CLEAN_DATA_VERSION);
};

const persistRecord = <T extends { id: string }>(collection: PersistedCollection, record: T) => {
  void apiRequest(`/api/data/${collection}/${encodeURIComponent(record.id)}`, {
    method: 'PUT',
    body: JSON.stringify(record),
  }).catch((error) => console.warn(`No se pudo sincronizar ${collection}:`, error));
};

const removeRecord = (collection: PersistedCollection, id: string) => {
  void apiRequest(`/api/data/${collection}/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  }).catch((error) => console.warn(`No se pudo eliminar ${collection}:`, error));
};

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  clearLegacyDemoData();

  const [users, setUsers] = useState<User[]>([]);
  const [currentUser, setCurrentUser] = useState<User>(BOOTSTRAP_USER);
  const [tasks, setTasks] = useState<Task[]>([]);

  // Daily Tasks Auto-Reset Effect for new calendar days
  useEffect(() => {
    const todayStr = new Date().toISOString().split('T')[0];
    setTasks(prev => prev.map(t => {
      if (t.isDaily && t.lastCompletedDate && t.lastCompletedDate !== todayStr) {
        // Reset task for the new day
        return {
          ...t,
          status: 'pending',
          subtasks: t.subtasks.map(s => ({ ...s, completed: false }))
        };
      }
      return t;
    }));
  }, []);

  const [sops, setSops] = useState<SOPProcedure[]>([]);

  const [kpis] = useState<KPIMetric[]>(INITIAL_KPIS);

  const [goals, setGoals] = useState<Goal[]>([]);
  const [salesBudgets, setSalesBudgets] = useState<SalesBudget[]>([]);
  const [dailySales, setDailySales] = useState<DailySale[]>([]);
  const [stores, setStores] = useState<Store[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [activityLogs, setActivityLogs] = useState<ActivityLog[]>([]);

  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    return (localStorage.getItem('stoners_theme') as 'dark' | 'light') || 'light';
  });

  const [activeTab, setActiveTab] = useState<'dashboard' | 'tasks' | 'sops' | 'kpis' | 'team' | 'exports' | 'supabase_cloud' | 'sales' | 'stores'>('dashboard');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedDeptFilter, setSelectedDeptFilter] = useState<Department | 'all'>('all');
  const [isSyncing, setIsSyncing] = useState(true);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [hasRegisteredUsers, setHasRegisteredUsers] = useState(users.length > 0);
  const [apiSessionToken, setApiSessionTokenState] = useState(getApiSessionToken);

  useEffect(() => {
    const expireSession = () => {
      setApiSessionTokenState('');
      setCurrentUser(BOOTSTRAP_USER);
      setUsers([]);
    };
    window.addEventListener('stoners-session-expired', expireSession);
    return () => window.removeEventListener('stoners-session-expired', expireSession);
  }, []);

  useEffect(() => {
    apiRequest<{ hasUsers: boolean }>('/api/auth/status')
      .then(({ hasUsers }) => setHasRegisteredUsers(hasUsers))
      .catch((error) => console.warn('No se pudo consultar el estado de usuarios:', error));
  }, []);

  // PostgreSQL es la fuente de verdad; localStorage queda únicamente como caché de interfaz.
  useEffect(() => {
    if (!apiSessionToken) {
      setIsSyncing(false);
      return;
    }
    let cancelled = false;
    apiRequest<BootstrapPayload>('/api/bootstrap')
      .then((data) => {
        if (cancelled) return;
        if (data.currentUser) setCurrentUser(data.currentUser);
        setUsers(data.users || []);
        setTasks(data.tasks || []);
        setSops(data.sops || []);
        setGoals(data.goals || []);
        setNotifications(data.notifications || []);
        setActivityLogs(data.activity_logs || []);
        setSalesBudgets(data.sales_budgets || []);
        setDailySales(data.daily_sales || []);
        setStores(data.stores || []);
        setIsSyncing(true);
      })
      .catch((error) => {
        console.warn('No se pudo cargar el estado desde PostgreSQL:', error);
        setIsSyncing(false);
      });

    return () => {
      cancelled = true;
    };
  }, [apiSessionToken]);

  // Google Auth & Gmail Integration State
  const [googleUser, setGoogleUser] = useState<FirebaseUser | null>(null);
  const [googleAccessToken, setGoogleAccessToken] = useState<string | null>(null);
  const [isGoogleLoading, setIsGoogleLoading] = useState<boolean>(false);
  const [gmailMessages, setGmailMessages] = useState<GmailMessageSummary[]>([]);
  const [isFetchingGmail, setIsFetchingGmail] = useState<boolean>(false);

  // Fetch operational emails from Gmail
  const refreshGmailMessages = async () => {
    if (!googleAccessToken) return;
    setIsFetchingGmail(true);
    try {
      const msgs = await fetchRecentGmailMessages(googleAccessToken, 10);
      setGmailMessages(msgs);
    } catch (err) {
      console.error('Error al obtener correos de Gmail:', err);
    } finally {
      setIsFetchingGmail(false);
    }
  };

  // Setup Firebase Auth listener on startup
  useEffect(() => {
    const unsubscribe = initAuth(
      (fbUser, token) => {
        setGoogleUser(fbUser);
        if (token) {
          setGoogleAccessToken(token);
          fetchRecentGmailMessages(token, 8).then(msgs => {
            if (msgs && msgs.length > 0) setGmailMessages(msgs);
          }).catch(console.error);
        }
      },
      () => {
        setGoogleUser(null);
        setGoogleAccessToken(null);
        setGmailMessages([]);
      }
    );
    return () => {
      if (typeof unsubscribe === 'function') unsubscribe();
    };
  }, []);

  // Google Sign In action
  const signInWithGoogle = async (): Promise<User | null> => {
    setIsGoogleLoading(true);
    try {
      const result = await googleSignIn();
      setGoogleUser(result.user);
      if (result.accessToken) {
        setGoogleAccessToken(result.accessToken);
        fetchRecentGmailMessages(result.accessToken, 10).then(setGmailMessages).catch(console.error);
      }

      const idToken = await result.user.getIdToken();
      const authResponse = await apiRequest<AuthResponse>('/api/auth/google', {
        method: 'POST',
        body: JSON.stringify({ idToken }),
      });
      setApiSessionToken(authResponse.token);
      setApiSessionTokenState(authResponse.token);
      const matchedUser = authResponse.user;
      setUsers(prev => [matchedUser, ...prev.filter(user => user.id !== matchedUser.id)]);
      setCurrentUser(matchedUser);
      setHasRegisteredUsers(true);

      // Add audit log and notification
      const notif: NotificationItem = {
        id: `notif-g-${Date.now()}`,
        userId: matchedUser.id,
        title: 'Inicio de Sesión con Google',
        message: `Autenticación exitosa con la cuenta de Gmail (${result.user.email}).`,
        timestamp: 'Ahora mismo',
        type: 'system',
        read: false
      };
      setNotifications(prev => [notif, ...prev]);
      persistRecord('notifications', notif);

      return matchedUser;
    } catch (error: any) {
      console.error('Error al iniciar sesión con Google:', error);
      throw error;
    } finally {
      setIsGoogleLoading(false);
    }
  };

  const signInWithPin = async (email: string, pin: string): Promise<User> => {
    const authResponse = await apiRequest<AuthResponse>('/api/auth/pin', {
      method: 'POST',
      body: JSON.stringify({ email, pin }),
    });
    setApiSessionToken(authResponse.token);
    setApiSessionTokenState(authResponse.token);
    setCurrentUser(authResponse.user);
    setUsers(prev => [authResponse.user, ...prev.filter(user => user.id !== authResponse.user.id)]);
    return authResponse.user;
  };

  // Google Sign Out action
  const signOutGoogle = async () => {
    setIsGoogleLoading(true);
    try {
      await googleSignOut();
      clearApiSessionToken();
      setApiSessionTokenState('');
      setGoogleUser(null);
      setGoogleAccessToken(null);
      setGmailMessages([]);
      setCurrentUser(BOOTSTRAP_USER);
      setUsers([]);
      setTasks([]);
      setSops([]);
      setGoals([]);
      setNotifications([]);
      setActivityLogs([]);
      setSalesBudgets([]);
      setDailySales([]);
      setStores([]);
    } catch (err) {
      console.error('Error al cerrar sesión de Google:', err);
    } finally {
      setIsGoogleLoading(false);
    }
  };

  useEffect(() => {
    localStorage.setItem('stoners_theme', theme);
    if (theme === 'dark') {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  }, [theme]);

  // Connect to SSE Server for real-time multi-device sync
  useEffect(() => {
    let eventSource: EventSource | null = null;
    try {
      const sessionToken = apiSessionToken;
      if (!sessionToken) {
        setIsSyncing(false);
        return;
      }
      eventSource = new EventSource(`${apiUrl('/api/sync')}?token=${encodeURIComponent(sessionToken)}`);
      eventSource.onopen = () => setIsSyncing(true);
      eventSource.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          if (data.type === 'TASK_CREATED') {
            setTasks(prev => [data.payload, ...prev.filter(t => t.id !== data.payload.id)]);
          } else if (data.type === 'TASK_UPDATED') {
            setTasks(prev => prev.map(t => t.id === data.payload.id ? data.payload : t));
          } else if (data.type === 'TASK_DELETED') {
            setTasks(prev => prev.filter(t => t.id !== data.payload.id));
          } else if (data.type === 'NOTIFICATION_NEW') {
            setNotifications(prev => [data.payload, ...prev.filter(item => item.id !== data.payload.id)]);
          } else if (data.type === 'USER_CREATED' || data.type === 'USER_UPDATED') {
            setUsers(prev => [data.payload, ...prev.filter(item => item.id !== data.payload.id)]);
          } else if (data.type === 'SOP_CREATED') {
            setSops(prev => [data.payload, ...prev.filter(item => item.id !== data.payload.id)]);
          } else if (data.type === 'DATA_UPSERTED') {
            const { collection, record } = data.payload;
            const upsert = <T extends { id: string }>(items: T[]) => [record, ...items.filter(item => item.id !== record.id)];
            if (collection === 'users') setUsers(upsert);
            if (collection === 'tasks') setTasks(upsert);
            if (collection === 'sops') setSops(upsert);
            if (collection === 'goals') setGoals(upsert);
            if (collection === 'notifications') setNotifications(upsert);
            if (collection === 'activity_logs') setActivityLogs(upsert);
            if (collection === 'sales_budgets') setSalesBudgets(upsert);
            if (collection === 'daily_sales') setDailySales(upsert);
            if (collection === 'stores') setStores(upsert);
          } else if (data.type === 'DATA_DELETED') {
            const { collection, id } = data.payload;
            if (collection === 'users') setUsers(prev => prev.filter(item => item.id !== id));
            if (collection === 'tasks') setTasks(prev => prev.filter(item => item.id !== id));
            if (collection === 'sops') setSops(prev => prev.filter(item => item.id !== id));
            if (collection === 'goals') setGoals(prev => prev.filter(item => item.id !== id));
            if (collection === 'notifications') setNotifications(prev => prev.filter(item => item.id !== id));
            if (collection === 'activity_logs') setActivityLogs(prev => prev.filter(item => item.id !== id));
            if (collection === 'sales_budgets') setSalesBudgets(prev => prev.filter(item => item.id !== id));
            if (collection === 'daily_sales') setDailySales(prev => prev.filter(item => item.id !== id));
            if (collection === 'stores') setStores(prev => prev.filter(item => item.id !== id));
          }
        } catch (e) {
          console.warn('SSE Parse error', e);
        }
      };
      eventSource.onerror = () => {
        setIsSyncing(false);
      };
    } catch (err) {
      setIsSyncing(false);
    }

    return () => {
      if (eventSource) eventSource.close();
    };
  }, [apiSessionToken]);

  const toggleTheme = () => {
    setTheme(prev => prev === 'dark' ? 'light' : 'dark');
  };

  const logActivity = (action: string, details: string, dept: Department) => {
    const newAct: ActivityLog = {
      id: `act-${Date.now()}`,
      userId: currentUser.id,
      userName: currentUser.name,
      action,
      details,
      timestamp: new Date().toLocaleString('es-CO'),
      department: dept
    };
    setActivityLogs(prev => [newAct, ...prev]);
    persistRecord('activity_logs', newAct);
  };

  const addTask = (newTaskData: Omit<Task, 'id' | 'code' | 'createdDate' | 'actualHours' | 'notes'>) => {
    const codeNumber = Math.floor(100 + Math.random() * 900);
    const newTask: Task = {
      ...newTaskData,
      id: `task-${Date.now()}`,
      code: `TSK-${codeNumber}`,
      createdDate: new Date().toISOString().split('T')[0],
      actualHours: 0,
      notes: []
    };

    setTasks(prev => [newTask, ...prev]);

    logActivity('Creación de Tarea', `Creó la tarea ${newTask.code}: ${newTask.title}`, newTask.department);

    // Call server API asynchronously
    apiRequest<Task>('/api/tasks', {
      method: 'POST',
      body: JSON.stringify(newTask)
    }).catch(e => console.warn('Server sync error', e));
  };

  const updateTask = (taskId: string, updates: Partial<Task>) => {
    const todayStr = new Date().toISOString().split('T')[0];

    setTasks(prev => prev.map(t => {
      if (t.id === taskId) {
        let finalUpdates = { ...updates };
        if (updates.status === 'completed') {
          finalUpdates.lastCompletedDate = todayStr;
        } else if (updates.status && t.isDaily) {
          if (t.lastCompletedDate === todayStr) {
            finalUpdates.lastCompletedDate = '';
          }
        }

        const updated = { ...t, ...finalUpdates };
        if (updates.status === 'completed' && t.status !== 'completed') {
          logActivity('Tarea Completada', `Marcó como completada la tarea ${t.code}`, t.department);
        }
        return updated;
      }
      return t;
    }));

    apiRequest<Task>(`/api/tasks/${taskId}`, {
      method: 'PUT',
      body: JSON.stringify(updates)
    }).catch(e => console.warn('Server sync error', e));
  };

  const deleteTask = (taskId: string) => {
    const taskToDelete = tasks.find(t => t.id === taskId);
    if (taskToDelete) {
      logActivity('Tarea Eliminada', `Eliminó la tarea ${taskToDelete.code}`, taskToDelete.department);
    }
    setTasks(prev => prev.filter(t => t.id !== taskId));

    apiRequest<{ success: boolean }>(`/api/tasks/${taskId}`, {
      method: 'DELETE'
    }).catch(e => console.warn('Server sync error', e));
  };

  const toggleSubtask = (taskId: string, subtaskId: string) => {
    const todayStr = new Date().toISOString().split('T')[0];
    setTasks(prev => prev.map(t => {
      if (t.id === taskId) {
        const updatedSubtasks = t.subtasks.map(s => s.id === subtaskId ? { ...s, completed: !s.completed } : s);
        const allDone = updatedSubtasks.length > 0 && updatedSubtasks.every(s => s.completed);

        const updatedTask: Task = {
          ...t,
          subtasks: updatedSubtasks,
          status: allDone ? 'completed' : (t.status === 'completed' ? 'in_progress' : t.status),
          lastCompletedDate: allDone ? todayStr : (t.lastCompletedDate === todayStr && !allDone ? '' : t.lastCompletedDate)
        };
        persistRecord('tasks', updatedTask);
        return updatedTask;
      }
      return t;
    }));
  };

  const importTasksFromExcel = (importedTasks: Task[]) => {
    setTasks(prev => [...importedTasks, ...prev]);
    importedTasks.forEach(task => persistRecord('tasks', task));
    logActivity('Importación Masiva', `Importó ${importedTasks.length} tareas desde Excel/CSV`, currentUser.department);
  };

  const addUser = (userData: Omit<User, 'id' | 'productivityScore' | 'tasksCompletedThisMonth' | 'lastActive'>) => {
    const newUser: User = {
      ...userData,
      id: `usr-${Date.now()}`,
      productivityScore: 100,
      tasksCompletedThisMonth: 0,
      lastActive: 'Nuevo ingreso'
    };
    setUsers(prev => [...prev, newUser]);
    void apiRequest<User>('/api/users', {
      method: 'POST',
      body: JSON.stringify(newUser),
    }).catch(error => console.warn('No se pudo sincronizar el usuario:', error));
    logActivity('Usuario Creado', `Registró al colaborador ${newUser.name} como ${newUser.role}`, newUser.department);
  };

  const addSOP = (sopData: Omit<SOPProcedure, 'id' | 'code' | 'lastUpdated' | 'acknowledgedBy'>) => {
    const code = `SOP-${sopData.department.substring(0, 4).toUpperCase()}-${Math.floor(10 + Math.random() * 90)}`;
    const newSOP: SOPProcedure = {
      ...sopData,
      id: `sop-${Date.now()}`,
      code,
      lastUpdated: new Date().toISOString().split('T')[0],
      acknowledgedBy: []
    };
    setSops(prev => [newSOP, ...prev]);
    void apiRequest<SOPProcedure>('/api/sops', {
      method: 'POST',
      body: JSON.stringify(newSOP),
    }).catch(error => console.warn('No se pudo sincronizar el SOP:', error));
    logActivity('Nuevo SOP Publicado', `Publicó el manual ${newSOP.code}: ${newSOP.title}`, newSOP.department);
  };

  const acknowledgeSOP = (sopId: string) => {
    setSops(prev => prev.map(sop => {
      if (sop.id === sopId) {
        const already = sop.acknowledgedBy.some(a => a.userId === currentUser.id);
        if (already) return sop;
        const updatedAck = [
          ...sop.acknowledgedBy,
          { userId: currentUser.id, userName: currentUser.name, timestamp: new Date().toLocaleString('es-CO') }
        ];
        const updatedSOP = { ...sop, acknowledgedBy: updatedAck };
        persistRecord('sops', updatedSOP);
        return updatedSOP;
      }
      return sop;
    }));
    logActivity('Firma de Conformidad SOP', `Firmó conformidad para el manual ${sopId}`, currentUser.department);
  };

  const addGoal = (goalData: Omit<Goal, 'id' | 'progressPercentage' | 'status'>) => {
    const newGoal: Goal = {
      ...goalData,
      id: `goal-${Date.now()}`,
      progressPercentage: 0,
      status: 'active'
    };
    setGoals(prev => [newGoal, ...prev]);
    persistRecord('goals', newGoal);
  };

  const addOrUpdateSalesBudget = (budgetData: Omit<SalesBudget, 'id'>) => {
    setSalesBudgets(prev => {
      const existingIndex = prev.findIndex(b => b.sellerId === budgetData.sellerId && b.month === budgetData.month);
      if (existingIndex >= 0) {
        const updated = [...prev];
        updated[existingIndex] = {
          ...updated[existingIndex],
          targetAmount: budgetData.targetAmount,
          notes: budgetData.notes,
          sellerName: budgetData.sellerName
        };
        persistRecord('sales_budgets', updated[existingIndex]);
        return updated;
      } else {
        const newBudget: SalesBudget = {
          ...budgetData,
          id: `bg-${Date.now()}`
        };
        persistRecord('sales_budgets', newBudget);
        return [newBudget, ...prev];
      }
    });

    logActivity('Presupuesto Asignado', `Asignó presupuesto mensual de ${budgetData.targetAmount.toLocaleString()} COP a ${budgetData.sellerName}`, 'admin');
  };

  const deleteSalesBudget = (id: string) => {
    setSalesBudgets(prev => prev.filter(b => b.id !== id));
    removeRecord('sales_budgets', id);
    logActivity('Presupuesto Eliminado', `Eliminó registro de presupuesto ID ${id}`, 'admin');
  };

  const addDailySale = (saleData: Omit<DailySale, 'id' | 'timestamp'>) => {
    const newSale: DailySale = {
      ...saleData,
      id: `sale-${Date.now()}`,
      timestamp: new Date().toLocaleString('es-CO')
    };
    setDailySales(prev => [newSale, ...prev]);
    persistRecord('daily_sales', newSale);
    logActivity('Registro de Venta', `Vendedor ${saleData.sellerName} registró venta de $${saleData.amount.toLocaleString()} por canal ${saleData.channel}`, 'sales');
  };

  const updateDailySale = (id: string, updates: Partial<DailySale>) => {
    setDailySales(prev => prev.map(s => {
      if (s.id !== id) return s;
      const updated = { ...s, ...updates };
      persistRecord('daily_sales', updated);
      return updated;
    }));
    logActivity('Venta Actualizada', `Modificó datos de venta ID ${id}`, 'sales');
  };

  const deleteDailySale = (id: string) => {
    setDailySales(prev => prev.filter(s => s.id !== id));
    removeRecord('daily_sales', id);
    logActivity('Venta Eliminada', `Eliminó registro de venta ID ${id}`, 'sales');
  };

  // Desactivar conserva el historial (ventas, metas, tareas) pero quita el acceso
  // y lo saca de las tiendas asignadas. Reactivar devuelve el acceso.
  const setUserActive = (userId: string, active: boolean) => {
    const target = users.find(u => u.id === userId);
    if (!target || userId === currentUser.id) return;

    const updatedUser: User = active
      ? { ...target, active: true, deactivatedAt: undefined }
      : { ...target, active: false, deactivatedAt: new Date().toISOString(), storeIds: [] };
    setUsers(prev => prev.map(u => (u.id === userId ? updatedUser : u)));
    persistRecord('users', updatedUser);

    if (!active) {
      setStores(prev => prev.map(s => {
        if (!s.assignedSellerIds?.includes(userId)) return s;
        const updated = { ...s, assignedSellerIds: s.assignedSellerIds.filter(id => id !== userId) };
        persistRecord('stores', updated);
        return updated;
      }));
    }

    logActivity(
      active ? 'Colaborador Reactivado' : 'Colaborador Desactivado',
      `${active ? 'Reactivó' : 'Desactivó'} a ${target.name}${active ? '' : ' (ya no trabaja en Stoners; se conserva su historial)'}`,
      target.department
    );
  };

  const addStore = (storeData: Omit<Store, 'id'>) => {
    const newStore: Store = {
      ...storeData,
      id: `str-${Date.now()}`
    };
    setStores(prev => [...prev, newStore]);
    persistRecord('stores', newStore);
    logActivity('Sede Creada', `Registró la sede ${newStore.name} (${newStore.city})`, 'admin');
  };

  const updateStore = (id: string, updates: Partial<Store>) => {
    setStores(prev => prev.map(s => {
      if (s.id !== id) return s;
      const updated = { ...s, ...updates };
      persistRecord('stores', updated);
      return updated;
    }));
    logActivity('Sede Actualizada', `Actualizó información de la sede ID ${id}`, 'admin');
  };

  const deleteStore = (id: string) => {
    setStores(prev => prev.filter(s => s.id !== id));
    removeRecord('stores', id);
    logActivity('Sede Eliminada', `Eliminó la sede ID ${id}`, 'admin');
  };

  const assignSellersToStore = (storeId: string, sellerIds: string[]) => {
    const targetStore = stores.find(s => s.id === storeId);
    if (!targetStore) return;

    // Update store assigned sellers
    setStores(prev => prev.map(s => {
      if (s.id !== storeId) return s;
      const updated = { ...s, assignedSellerIds: sellerIds };
      persistRecord('stores', updated);
      return updated;
    }));

    // Also update users storeIds
    setUsers(prev => prev.map(u => {
      const currentStoreIds = u.storeIds || [];
      let updatedUser = u;
      if (sellerIds.includes(u.id)) {
        if (!currentStoreIds.includes(storeId)) {
          updatedUser = { ...u, storeIds: [...currentStoreIds, storeId] };
        }
      } else {
        if (currentStoreIds.includes(storeId)) {
          updatedUser = { ...u, storeIds: currentStoreIds.filter(id => id !== storeId) };
        }
      }
      if (updatedUser !== u) persistRecord('users', updatedUser);
      return updatedUser;
    }));

    logActivity('Asignación de Vendedores', `Actualizó vendedores asignados a ${targetStore.name} (${sellerIds.length} vendedores)`, 'admin');
  };

  const markAsRead = (notifId: string) => {
    setNotifications(prev => prev.map(n => {
      if (n.id !== notifId) return n;
      const updated = { ...n, read: true };
      persistRecord('notifications', updated);
      return updated;
    }));
  };

  const markAllAsRead = () => {
    setNotifications(prev => prev.map(n => {
      const updated = { ...n, read: true };
      persistRecord('notifications', updated);
      return updated;
    }));
  };

  const unreadNotificationCount = notifications.filter(n => !n.read && n.userId === currentUser.id).length;

  return (
    <AppContext.Provider
      value={{
        currentUser,
        setCurrentUser,
        users,
        hasRegisteredUsers,
        isAuthenticated: Boolean(apiSessionToken && currentUser.id !== BOOTSTRAP_USER.id),
        addUser,
        setUserActive,
        tasks,
        addTask,
        updateTask,
        deleteTask,
        toggleSubtask,
        importTasksFromExcel,
        sops,
        addSOP,
        acknowledgeSOP,
        kpis,
        goals,
        addGoal,
        salesBudgets,
        addOrUpdateSalesBudget,
        deleteSalesBudget,
        dailySales,
        addDailySale,
        updateDailySale,
        deleteDailySale,
        stores,
        addStore,
        updateStore,
        deleteStore,
        assignSellersToStore,
        notifications,
        unreadNotificationCount,
        markAsRead,
        markAllAsRead,
        activityLogs,
        theme,
        toggleTheme,
        activeTab,
        setActiveTab,
        searchQuery,
        setSearchQuery,
        selectedDeptFilter,
        setSelectedDeptFilter,
        isSyncing,
        soundEnabled,
        setSoundEnabled,
        googleUser,
        googleAccessToken,
        isGoogleLoading,
        signInWithGoogle,
        signInWithPin,
        signOutGoogle,
        gmailMessages,
        refreshGmailMessages,
        isFetchingGmail
      }}
    >
      {children}
    </AppContext.Provider>
  );
};

export const useApp = () => {
  const context = useContext(AppContext);
  if (!context) {
    throw new Error('useApp must be used within an AppProvider');
  }
  return context;
};
