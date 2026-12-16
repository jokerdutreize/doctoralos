import { Routes, Route, Navigate } from 'react-router-dom'
import { PatientProvider }    from './contexts/PatientContext'
import { AuthProvider }       from './contexts/AuthContext'
import { ThemeProvider }      from './contexts/ThemeContext'
import Layout                 from './components/layout/Layout'
import ProtectedRoute         from './components/auth/ProtectedRoute'
import SimulatedOnly          from './components/ui/SimulatedData'
import ErrorBoundary          from './components/ui/ErrorBoundary'
import RequirePermission      from './components/auth/RequirePermission'
import { ToastProvider }      from './contexts/ToastContext'
import { usePermissions }     from './hooks/usePermissions'

// Pages
import Login                 from './pages/Login'
import DoctorDashboard       from './pages/DoctorDashboard'
import PatientList           from './pages/PatientList'
import PatientProfileLayout  from './pages/patients/PatientProfileLayout'
import ClinicalTimeline      from './pages/ClinicalTimeline'
import RiskPrediction        from './pages/RiskPrediction'
import InterventionSimulator from './pages/InterventionSimulator'
import Laboratory            from './pages/Laboratory'
import Medication            from './pages/Medication'
import Imaging               from './pages/Imaging'
import Alerts                from './pages/Alerts'
import DigitalTwin           from './pages/DigitalTwin'
import Appointments          from './pages/Appointments'
import HospitalAnalytics     from './pages/HospitalAnalytics'
import Research              from './pages/Research'
import Reports               from './pages/Reports'
import Settings              from './pages/Settings'
import AuditLogs             from './pages/AuditLogs'
import AdminDashboard        from './pages/admin/AdminDashboard'
import UserManagement        from './pages/admin/UserManagement'
import PatientManagement     from './pages/admin/PatientManagement'

/** Super admins land on the platform dashboard; everyone else on their own. */
function Home() {
  const { isSuperAdmin } = usePermissions()
  return isSuperAdmin ? <Navigate to="/admin" replace /> : <DoctorDashboard />
}

const Clinical = ({ children }: { children: React.ReactNode }) =>
  <RequirePermission perm="patients.view_clinical">{children}</RequirePermission>

export default function App() {
  return (
    <ThemeProvider>
    <AuthProvider>
    <ToastProvider>
      <PatientProvider>
        <Routes>
          {/* Public */}
          <Route path="/login" element={<Login />} />

          {/* Protected */}
          <Route path="/*" element={
            <ProtectedRoute>
              <Layout>
                <ErrorBoundary>
                <Routes>
                  <Route path="/"                 element={<Home />} />
                  <Route path="/dashboard"        element={<DoctorDashboard />} />
                  <Route path="/patients"         element={<PatientList />} />
                  <Route path="/patients/:id/*"   element={<PatientProfileLayout />} />
                  <Route path="/appointments"     element={<SimulatedOnly title="Appointments" reason="This page listed generated appointments. No appointment records exist yet, and the scheduling screen is not connected to the appointments API."><Appointments /></SimulatedOnly>} />
                  <Route path="/alerts"           element={<Alerts />} />
                  <Route path="/timeline"         element={<Clinical><SimulatedOnly title="Clinical timeline" reason="The timeline was built from generated lab values and events, not recorded data. Recorded events and follow-up are in each patient's Medical history tab."><ClinicalTimeline /></SimulatedOnly></Clinical>} />
                  <Route path="/laboratory"       element={<Clinical><SimulatedOnly title="Laboratory" reason="This page showed generated values. Recorded laboratory results are in each patient's Labs tab."><Laboratory /></SimulatedOnly></Clinical>} />
                  <Route path="/medication"       element={<Clinical><SimulatedOnly title="Medication" reason="No prescriptions are recorded in this system, and this page showed generated medications and tacrolimus levels."><Medication /></SimulatedOnly></Clinical>} />
                  <Route path="/imaging"          element={<Clinical><SimulatedOnly title="Imaging" reason="No imaging studies are recorded in this system, and this page showed generated studies."><Imaging /></SimulatedOnly></Clinical>} />
                  <Route path="/risk"             element={<Clinical><RiskPrediction /></Clinical>} />
                  <Route path="/digital-twin"     element={<Clinical><SimulatedOnly title="Digital twin" reason="This page showed generated graft-survival and risk figures. No validated model exists for them."><DigitalTwin /></SimulatedOnly></Clinical>} />
                  <Route path="/intervention"     element={<Clinical><SimulatedOnly title="Intervention simulator" reason="This simulator projected treatment effects from generated data and an unvalidated formula. It is disabled until a validated model exists."><InterventionSimulator /></SimulatedOnly></Clinical>} />
                  <Route path="/research"         element={<Clinical><Research /></Clinical>} />
                  <Route path="/analytics"        element={<Clinical><HospitalAnalytics /></Clinical>} />
                  <Route path="/reports"          element={<Reports />} />
                  <Route path="/settings"         element={<Settings />} />
                  <Route path="/audit"            element={<RequirePermission perm="audit.view"><AuditLogs /></RequirePermission>} />
                  {/* Administration */}
                  <Route path="/admin"            element={<RequirePermission superAdmin perm="analytics.platform"><AdminDashboard /></RequirePermission>} />
                  <Route path="/admin/users"      element={<RequirePermission superAdmin perm="users.manage"><UserManagement /></RequirePermission>} />
                  <Route path="/admin/patients"   element={
                    <RequirePermission anyOf={['patients.assign', 'patients.archive', 'patients.create']}>
                      <PatientManagement />
                    </RequirePermission>} />
                </Routes>
                </ErrorBoundary>
              </Layout>
            </ProtectedRoute>
          } />
        </Routes>
      </PatientProvider>
    </ToastProvider>
    </AuthProvider>
    </ThemeProvider>
  )
}
