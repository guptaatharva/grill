import Header from './components/Header.jsx'
import ProfileCard from './components/ProfileCard.jsx'
import Counter from './components/Counter.jsx'
import './App.css'

// The same ProfileCard component, used twice with different props.
const people = [
  {
    id: 1,
    name: 'Atharva Gupta',
    role: 'Student, building Grill',
    skills: ['HTML & CSS', 'JavaScript', 'React', 'Node.js'],
  },
  {
    id: 2,
    name: 'Grill Examiner',
    role: 'Runs the viva',
    skills: ['Asking questions', 'Reading code', 'Fair marking'],
  },
]

function App() {
  return (
    <main className="page">
      <Header title="Grill: get grilled on your repo" />
      <div className="cards">
        {people.map((p) => (
          <ProfileCard key={p.id} name={p.name} role={p.role} skills={p.skills} />
        ))}
      </div>
      <Counter />
    </main>
  )
}

export default App
