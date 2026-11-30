// A card for one person. `skills` is an array, rendered as a list with .map().
// Each skill name is unique within one card, so it is used as the key.
function ProfileCard({ name, role, skills }) {
  return (
    <article className="card">
      <h2 className="card-name">{name}</h2>
      <p className="card-role">{role}</p>
      <h3 className="card-label">Skills</h3>
      <ul className="skills">
        {skills.map((skill) => (
          <li key={skill}>{skill}</li>
        ))}
      </ul>
    </article>
  )
}

export default ProfileCard
