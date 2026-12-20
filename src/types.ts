export type Portfolio = {
  name: string; photoUrl: string; headline: string; email: string; phone: string; location: string; website: string; linkedin: string;
  summary: string; achievements: string[]; skills: string[]; courses: string[]; experience: { company: string; role: string; dates: string; description: string }[];
  education: string[]; projects: { name: string; description: string }[]; sourceText: string; slug: string; template: "executive"|"creative"|"developer"|"professional";
};
