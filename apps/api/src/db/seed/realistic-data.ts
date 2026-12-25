import { slugify } from '@devconnect/shared';

/**
 * Lists for `pnpm db:seed:large --realistic`: names, skills and post texts whose frequencies look
 * like real ones, for measuring search (docs/database.md). Data and pure functions only, so it's safe
 * to import anywhere, unlike large.ts. Combinations are made at random and mean nobody in particular.
 */
const list = (text: string) => text.trim().split(/\s+/);

export const FIRST_NAMES = list(`
  Aarav Aditi Aditya Akash Akshay Alok Aman Amit Amrita Ananya Anika Anil Anjali Ankit Ankita Anushka
  Arjun Arnav Asha Ashwin Bhavna Chandra Deepa Deepak Devika Dhruv Divya Farhan Gaurav Gopal Harish
  Harsh Isha Ishaan Jaya Kabir Karan Kavya Kiran Krishna Lakshmi Madhav Manish Meera Mohit Nandini
  Neha Nikhil Nisha Pooja Pranav Prateek Priya Priyanka Rahul Rajesh Rakesh Ravi Rhea Ritika Rohan
  Rohit Sameer Sanjay Sarthak Shreya Shruti Siddharth Simran Sneha Suresh Tanvi Tejas Varun Vikram
  Vivek Yash Zara
  Alexander Alice Amelia Andrew Anna Benjamin Bruno Camila Carlos Charlotte Chen Clara Daniel David
  Diego Elena Emily Emma Erik Fatima Felix Gabriel Grace Hannah Henry Hiroshi Hugo Ingrid Isabella
  Jack James Joao Julia Kenji Laura Leon Liam Lucas Maria Mateo Michael Mina Mohammed Natalia Noah
  Olga Olivia Omar Oscar Pedro Rachel Ruby Samuel Sofia Sven Thomas Victoria William Yuki
`);

export const LAST_NAMES = list(`
  Agarwal Ahuja Bajaj Banerjee Basu Bhatt Bhattacharya Bose Chakraborty Chatterjee Chaudhary Chauhan
  Chopra Das Desai Deshmukh Deshpande Dutta Ganguly Ghosh Gokhale Goyal Gupta Iyer Iyengar Jain Jha
  Joshi Kankarej Kapoor Kaur Khan Khanna Krishnamurthy Kulkarni Kumar Malhotra Mehta Menon Mishra
  Mukherjee Nair Naidu Pandey Patel Pathak Patil Pillai Rao Rathore Reddy Saxena Sen Shah Sharma
  Shetty Shukla Singh Sinha Srinivasan Subramanian Thakur Tiwari Trivedi Varma Venkatesh Verma Yadav
  Anderson Andersson Becker Brown Costa Davies Diaz Dubois Evans Fernandez Fischer Garcia Gonzalez
  Hansen Hernandez Ivanova Johnson Jones Kim Kowalski Larsen Lee Martinez Meyer Miller Moreau Murphy
  Nakamura Nguyen Novak Oliveira Park Petrov Rodriguez Rossi Santos Schmidt Silva Smith Suzuki Tanaka
  Taylor Wagner Walker Wang Williams Wilson Zhang
`);

/** The most popular first: the seed picks the front of this list much more often. */
export const REALISTIC_SKILLS: { name: string; slug: string }[] = [
  ...[
    'JavaScript',
    'Python',
    'React',
    'Java',
    'SQL',
    'Node.js',
    'TypeScript',
    'Git',
    'HTML',
    'CSS',
  ],
  ...[
    'C++',
    'Docker',
    'PostgreSQL',
    'AWS',
    'Linux',
    'MySQL',
    'C',
    'MongoDB',
    'C#',
    'Machine Learning',
  ],
  ...['Express', 'Next.js', 'Kubernetes', 'Redis', 'Go', 'Spring Boot', 'Tailwind CSS', 'GraphQL'],
  ...['React Native', 'Django', 'Angular', 'Vue.js', 'PHP', '.NET', 'Azure', 'Kotlin', 'Flutter'],
  ...['Data Structures', 'Deep Learning', 'Pandas', 'NumPy', 'TensorFlow', 'PyTorch', 'Firebase'],
  ...['Rust', 'Ruby', 'Ruby on Rails', 'Swift', 'Dart', 'Flask', 'FastAPI', 'Laravel', 'Bash'],
  ...[
    'Google Cloud',
    'Terraform',
    'Ansible',
    'Jenkins',
    'GitHub Actions',
    'CI/CD',
    'Nginx',
    'Kafka',
  ],
  ...['RabbitMQ', 'Elasticsearch', 'SQLite', 'Oracle Database', 'Cassandra', 'DynamoDB', 'Prisma'],
  ...['Embedded C', 'Arduino', 'Raspberry Pi', 'MATLAB', 'R', 'Scala', 'Elixir', 'Haskell', 'Perl'],
  ...['Svelte', 'Three.js', 'Electron', 'Unity', 'Unreal Engine', 'OpenCV', 'Computer Vision'],
  ...[
    'Natural Language Processing',
    'Data Science',
    'Power BI',
    'Tableau',
    'Apache Spark',
    'Hadoop',
  ],
  ...[
    'UI/UX',
    'Figma',
    'Jest',
    'Selenium',
    'Cypress',
    'Playwright',
    'ASP.NET',
    'Solidity',
    'WebAssembly',
  ],
].map((name) => ({ name, slug: slugify(name) }));

/** The words of some Markdown files, in order, without the ones that are only punctuation. */
export function wordsOf(texts: readonly string[]): string[] {
  return texts.flatMap((text) => text.split(/\s+/)).filter((word) => /[\p{L}\p{N}]/u.test(word));
}
