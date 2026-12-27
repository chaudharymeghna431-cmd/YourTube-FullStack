# YourTube – Full Stack Video Streaming Platform

YourTube is a full-stack video streaming platform that allows users to upload, watch, download and manage videos. It includes secure authentication, subscription plans, payment integration and interactive features.

## Live Demo

- **Frontend:** https://your-tube-full-stack.vercel.app
- **Backend:** https://yourtube-backend-zn5i.onrender.com

## Features

### 1. Video Calling
- Real-time video calling
- Meeting controls
- Screen sharing
- Host approval

### 2. Download Management
- Secure video downloads
- Daily and monthly download limits
- Download history
- Duplicate download prevention

### 3. Subscription & Payment
- Free, Bronze, Silver and Gold plans
- Razorpay payment integration
- Subscription management
- Payment history and invoice generation

### 4. Advanced Video Player
- Custom playback controls
- Playback speed adjustment
- Fullscreen and Picture-in-Picture
- Resume video progress
- Autoplay next video

### 5. Smart Login & Security
- Email and Google authentication
- OTP-based device verification
- Trusted device management
- Session security

### 6. Interactive Comments
- Comments and replies
- Edit and delete comments
- Like/dislike functionality
- Reporting and moderation

## Technology Stack

**Frontend**
- Next.js
- React
- TypeScript
- CSS

**Backend**
- Node.js
- Express.js
- Socket.IO

**Database & Services**
- MongoDB Atlas
- Firebase Authentication
- Razorpay
- Resend

**Deployment**
- Vercel (Frontend)
- Render (Backend)

## Project Structure

```text
YourTube-FullStack/
│
├── yourtube/       # Next.js frontend
├── server/         # Express backend
└── .gitignore
```

## Installation & Setup

### Prerequisites
- Node.js
- npm
- MongoDB
- Git

### 1. Clone Repository

```bash
git clone https://github.com/chaudharymeghna431-cmd/YourTube-FullStack.git
cd YourTube-FullStack
```

### 2. Setup Backend

```bash
cd yourtube
npm install
npm start
```

Configure the required backend environment variables before starting the server.

### 3. Setup Frontend

Open another terminal:

```bash
cd yourtube
npm install
npm run dev
```

Open:

http://localhost:3000

## Environment Configuration

Configure the required environment variables for:
- MongoDB connection
- Firebase authentication
- Frontend and backend URLs
- Razorpay credentials
- Email delivery

Never upload API keys, passwords, service account files or other secrets to GitHub.

## Payment Information

Razorpay is currently configured in Test Mode. Test transactions do not collect real payments.

## Developer

**Meghna Chaudhary**

B.Tech – Artificial Intelligence and Machine Learning

## Project Purpose

Developed as part of the ElevanceSkills Full Stack Web Development Internship.
